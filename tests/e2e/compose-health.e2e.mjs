import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const composeFile = path.join(repositoryRoot, 'infra/compose/compose.yaml');
let activeEnvironment = process.env;
let activeSecret;

function run(command, args, options = {}) {
  if (command === 'docker' && args[0] === 'compose') {
    command = process.execPath;
    args = ['scripts/compose.mjs', ...args.slice(1)];
  }
  const { env = activeEnvironment, secret = activeSecret } = options;
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    timeout: options.timeout ?? 600_000,
    env,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const safeOutput = secret ? output.replaceAll(secret, '[REDACTED]') : output;
  if (options.expectSuccess !== false) {
    assert.equal(result.status, 0, `${command} ${args.join(' ')} failed:\n${safeOutput}`);
  }
  return {
    ...result,
    stdout: (result.stdout ?? '').replaceAll(secret ?? '\u0000', secret ? '[REDACTED]' : ''),
    stderr: (result.stderr ?? '').replaceAll(secret ?? '\u0000', secret ? '[REDACTED]' : ''),
    output: safeOutput,
  };
}

function assertSecretAbsent(value, label, secret) {
  assert.doesNotMatch(String(value ?? ''), new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${label} contains the runtime secret`);
}

function parseComposePs(output) {
  const trimmed = output.trim();
  if (trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  return trimmed.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function connectTcp(host, port, timeout = 3_000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeout);
    socket.once('connect', () => {
      socket.end();
      resolve();
    });
    socket.once('error', reject);
    socket.once('timeout', () => {
      socket.destroy();
      reject(new Error(`timed out connecting to ${host}:${port}`));
    });
  });
}

function remainingProjectResourceErrors(projectName) {
  const errors = [];
  const resources = [
    {
      label: 'containers',
      args: ['ps', '-a', '--filter', `label=com.docker.compose.project=${projectName}`, '--format', '{{.ID}}'],
    },
    {
      label: 'networks',
      args: ['network', 'ls', '--filter', `label=com.docker.compose.project=${projectName}`, '--format', '{{.ID}}'],
    },
    {
      label: 'volumes',
      args: ['volume', 'ls', '--filter', `label=com.docker.compose.project=${projectName}`, '--format', '{{.Name}}'],
    },
  ];

  for (const resource of resources) {
    const result = run('docker', resource.args, { expectSuccess: false });
    if (result.status !== 0) {
      errors.push(new Error(`failed to inspect remaining project ${resource.label}:\n${result.output}`));
    } else if (result.stdout.trim() !== '') {
      errors.push(new Error(`project ${resource.label} were not removed:\n${result.stdout.trim()}`));
    }
  }

  return errors;
}

test('M0 Compose stack builds, becomes healthy, stays private, and cleans up safely', { timeout: 900_000 }, async () => {
  const projectName = `mc-agent-m0-e2e-${process.pid}-${Date.now()}`.toLowerCase();
  const compose = ['compose', '--project-name', projectName, '--file', composeFile];
  const runtimeSecret = randomBytes(32).toString('base64url');
  const runtimeEnvironment = { ...process.env, POSTGRES_PASSWORD: runtimeSecret };
  const previousEnvironment = activeEnvironment;
  const previousSecret = activeSecret;
  activeEnvironment = runtimeEnvironment;
  activeSecret = runtimeSecret;
  let primaryError;
  const cleanupErrors = [];

  try {
    run('docker', [...compose, 'config']);
    run('docker', [...compose, 'up', '--build', '--wait', '--wait-timeout', '420'], { timeout: 720_000 });

    const services = parseComposePs(run('docker', [...compose, 'ps', '--format', 'json']).stdout);
    assert.deepEqual(
      services.map(({ Service }) => Service).sort(),
      ['agent-core', 'gateway', 'paper', 'paper-ingress', 'postgres', 'redis'],
    );
    for (const service of services) {
      assert.equal(service.Health, 'healthy', `${service.Service} health is ${service.Health}`);
    }

    run('docker', [...compose, 'exec', '-T', 'gateway', 'node', '-e',
      "const r=await fetch('http://127.0.0.1:3000/readyz');if(!r.ok)process.exit(1)"]);
    run('docker', [...compose, 'exec', '-T', 'agent-core', 'python', '-c',
      "import urllib.request; assert urllib.request.urlopen('http://127.0.0.1:8000/readyz').status == 200"]);
    run('docker', [...compose, 'exec', '-T', 'gateway', 'node', '-e',
      "const n=await import('node:net');const s=n.createConnection(25565,'paper');s.setTimeout(3000);await new Promise((ok,bad)=>{s.once('connect',ok);s.once('error',bad);s.once('timeout',()=>bad(Error('timeout')))});s.end()"]);
    run('docker', [...compose, 'exec', '-T', 'gateway', 'node', '-e',
      "const f=await import('node:fs');for(const p of ['typescript','vite','react','quicktype']){if(f.existsSync(`/workspace/node_modules/${p}`))throw Error(`unexpected runtime package: ${p}`)}await import('mineflayer');await import('mineflayer-pathfinder')"]);

    const paperPort = run('docker', [...compose, 'port', 'paper-ingress', '25565']).stdout.trim();
    assert.match(paperPort, /^127\.0\.0\.1:/);
    const [, publishedPort] = paperPort.match(/^127\.0\.0\.1:(\d+)$/);
    await connectTcp('127.0.0.1', Number(publishedPort));

    const inspect = JSON.parse(run('docker', ['inspect', ...services.map(({ ID }) => ID)]).stdout);
    for (const container of inspect) {
      const service = container.Config.Labels['com.docker.compose.service'];
      assertSecretAbsent(JSON.stringify({
        Config: container.Config,
        Args: container.Args,
        Path: container.Path,
        HostConfig: container.HostConfig,
        Mounts: container.Mounts,
      }), `${service} container metadata`, runtimeSecret);
    }
    for (const service of ['gateway', 'agent-core', 'paper', 'postgres']) {
      const container = inspect.find((item) => item.Config.Labels['com.docker.compose.service'] === service);
      assert.ok(container, `${service} container must exist for history check`);
      const history = run('docker', ['history', '--no-trunc', '--format', '{{.CreatedBy}}', container.Image]).stdout;
      assertSecretAbsent(history, `${service} image history`, runtimeSecret);
    }
    const networksByService = Object.fromEntries(inspect.map((container) => [
      container.Config.Labels['com.docker.compose.service'],
      Object.keys(container.NetworkSettings.Networks).map((name) => name.replace(`${projectName}_`, '')).sort(),
    ]));
    assert.deepEqual(networksByService.paper, ['game']);
    assert.deepEqual(networksByService['paper-ingress'], ['game', 'ingress']);
    assert.deepEqual(networksByService.gateway, ['control', 'game']);
    assert.deepEqual(networksByService['agent-core'], ['control', 'data']);
    assert.deepEqual(networksByService.postgres, ['data']);
    assert.deepEqual(networksByService.redis, ['data']);

    const internalNetworkNames = ['game', 'control', 'data'].map((name) => `${projectName}_${name}`);
    const networkInspect = JSON.parse(
      run('docker', ['network', 'inspect', ...internalNetworkNames]).stdout,
    );
    for (const networkName of internalNetworkNames) {
      const network = networkInspect.find(({ Name }) => Name === networkName);
      assert.ok(network, `${networkName} must exist`);
      assert.equal(network.Internal, true, `${networkName} must be an internal Docker network`);
    }

    for (const service of ['paper', 'paper-ingress', 'gateway', 'agent-core']) {
      const container = inspect.find((item) => item.Config.Labels['com.docker.compose.service'] === service);
      assert.ok(container, `${service} container must exist`);
      assert.ok(
        (container.HostConfig.CapDrop ?? []).some((capability) => capability.toLowerCase() === 'all'),
        `${service} must drop all capabilities`,
      );
      assert.ok(
        (container.HostConfig.SecurityOpt ?? []).includes('no-new-privileges:true'),
        `${service} must forbid privilege escalation`,
      );
    }

    const coreContainer = inspect.find((item) => item.Config.Labels['com.docker.compose.service'] === 'agent-core');
    assert.equal(coreContainer.HostConfig.ReadonlyRootfs, false, 'Core writable-root exception must be explicit');
    assert.equal(
      (coreContainer.Mounts ?? []).filter(({ Type }) => Type === 'volume').length,
      0,
      'Core writable-root exception must not add persistent volumes',
    );
    const secretMode = run('docker', [
      'exec', '-T', coreContainer.Id, 'stat', '-c', '%a', '/run/secrets/postgres_password',
    ]).stdout.trim();
    assert.match(secretMode, /^4/, 'runtime secret file must be read-only');

    for (const [service, port] of [['gateway', '3000'], ['agent-core', '8000'], ['postgres', '5432'], ['redis', '6379']]) {
      const container = inspect.find((item) => item.Config.Labels['com.docker.compose.service'] === service);
      const bindings = container.NetworkSettings.Ports?.[`${port}/tcp`];
      assert.ok(bindings == null || bindings.length === 0, `${service}:${port} has a real host binding`);
    }
  } catch (error) {
    primaryError = error;
  } finally {
    const down = run('docker', [...compose, 'down', '--volumes', '--remove-orphans', '--timeout', '30'], {
      expectSuccess: false,
      timeout: 120_000,
    });
    if (down.status !== 0) {
      cleanupErrors.push(new Error(`scoped Compose teardown failed:\n${down.output}`));
    }
    cleanupErrors.push(...remainingProjectResourceErrors(projectName));
  }

  const errors = [...(primaryError ? [primaryError] : []), ...cleanupErrors];
  activeEnvironment = previousEnvironment;
  activeSecret = previousSecret;
  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(errors, 'Compose acceptance and scoped cleanup both failed');
  }
});
