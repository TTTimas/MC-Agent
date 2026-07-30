import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const composeFile = path.join(repositoryRoot, 'infra/compose/compose.yaml');
const CONNECTION_THROTTLE_BACKOFF_MS = 5_000;
let activeEnvironment = process.env;
let activeSecret;

function delay(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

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

function parseEvidence(output) {
  const evidenceLine = output
    .split(/\r?\n/)
    .find((line) => line.startsWith('FIXED_WORLD_EVIDENCE='));
  assert.ok(evidenceLine, `fixed-world evidence line missing:\n${output}`);
  return JSON.parse(evidenceLine.slice('FIXED_WORLD_EVIDENCE='.length));
}

function runFixtureEntrypoint(image, volume, options = {}) {
  const dockerArguments = [
    'run',
    '--rm',
    '--user', '10001:10001',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges:true',
    '--mount', `source=${volume},target=/data`,
    '--tmpfs', '/tmp:rw,mode=1777',
    '--env', 'JAVA_OPTS=-version',
  ];
  if (options.maskFixtureSource) {
    dockerArguments.push('--tmpfs', '/opt/paper/fixed-world:ro,mode=0555');
  }
  dockerArguments.push(image);
  return run('docker', dockerArguments, { expectSuccess: options.expectSuccess });
}

function runFixtureCommand(image, volume, command) {
  return run('docker', [
    'run',
    '--rm',
    '--user', '10001:10001',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges:true',
    '--mount', `source=${volume},target=/data`,
    '--tmpfs', '/tmp:rw,mode=1777',
    '--entrypoint', 'bash',
    image,
    '-ceu',
    command,
  ]);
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

test('fixed world mutates, resets to its semantic hash, and proves chat/path/tag compatibility', { timeout: 1_200_000 }, () => {
  const projectName = `mc-agent-m0-world-e2e-${process.pid}-${Date.now()}`.toLowerCase();
  const compose = ['compose', '--project-name', projectName, '--file', composeFile];
  const runtimeSecret = randomBytes(32).toString('base64url');
  const runtimeEnvironment = { ...process.env, POSTGRES_PASSWORD: runtimeSecret };
  const previousEnvironment = activeEnvironment;
  const previousSecret = activeSecret;
  activeEnvironment = runtimeEnvironment;
  activeSecret = runtimeSecret;
  const marker = `m0-chat-${process.pid}-${Date.now()}`;
  const markerHash = createHash('sha256').update(marker, 'utf8').digest('hex');
  const fixtureVolume = `${projectName}-fixture-recovery`;
  let primaryError;
  let fixtureVolumeCreated = false;
  const cleanupErrors = [];

  try {
    run('docker', [...compose, 'config']);
    run('docker', [...compose, 'up', '--build', '--wait', '--wait-timeout', '420'], { timeout: 720_000 });

    const paperImage = run('docker', [...compose, 'images', '--quiet', 'paper']).stdout.trim();
    assert.match(paperImage, /^sha256:[a-f0-9]{64}$|^[a-f0-9]{12,64}$/);
    run('docker', ['volume', 'create', fixtureVolume]);
    fixtureVolumeCreated = true;
    runFixtureEntrypoint(paperImage, fixtureVolume);
    runFixtureCommand(
      paperImage,
      fixtureVolume,
      "printf 'recovery-sentinel\\n' > /data/world/datapacks/mc_agent_fixed/data/mc_agent/function/tick.mcfunction; mv /data/world/datapacks/mc_agent_fixed /data/world/datapacks/.mc_agent_fixed.previous; mkdir /data/world/datapacks/.mc_agent_fixed.staging; printf 'stale-staging\\n' > /data/world/datapacks/.mc_agent_fixed.staging/stale-marker; printf 'stale-scenario\\n' > /data/fixed-world/.scenario.v1.json.staging; test ! -e /data/world/datapacks/mc_agent_fixed",
    );
    const interruptedRecovery = runFixtureEntrypoint(paperImage, fixtureVolume, {
      expectSuccess: false,
      maskFixtureSource: true,
    });
    assert.notEqual(
      interruptedRecovery.status,
      0,
      `masked fixture source unexpectedly succeeded:\n${interruptedRecovery.output}`,
    );
    runFixtureCommand(
      paperImage,
      fixtureVolume,
      "test ! -e /data/world/datapacks/.mc_agent_fixed.previous; test \"$(cat /data/world/datapacks/mc_agent_fixed/data/mc_agent/function/tick.mcfunction)\" = recovery-sentinel; test ! -e /data/world/datapacks/.mc_agent_fixed.staging/stale-marker; test -d /data/world/datapacks/.mc_agent_fixed.staging; test ! -e /data/fixed-world/.scenario.v1.json.staging",
    );
    runFixtureEntrypoint(paperImage, fixtureVolume);
    runFixtureCommand(
      paperImage,
      fixtureVolume,
      "cmp /opt/paper/fixed-world/datapacks/mc_agent_fixed/data/mc_agent/function/tick.mcfunction /data/world/datapacks/mc_agent_fixed/data/mc_agent/function/tick.mcfunction; cmp /opt/paper/fixed-world/scenario.v1.json /data/fixed-world/scenario.v1.json; printf 'existing-world\\n' > /data/world/level.dat; printf 'fixture-sentinel\\n' > /data/world/datapacks/mc_agent_fixed/data/mc_agent/function/tick.mcfunction; printf 'scenario-sentinel\\n' > /data/fixed-world/scenario.v1.json",
    );
    runFixtureEntrypoint(paperImage, fixtureVolume);
    runFixtureCommand(
      paperImage,
      fixtureVolume,
      "test \"$(cat /data/world/level.dat)\" = existing-world; test \"$(cat /data/world/datapacks/mc_agent_fixed/data/mc_agent/function/tick.mcfunction)\" = fixture-sentinel; test \"$(cat /data/fixed-world/scenario.v1.json)\" = scenario-sentinel",
    );

    const baseline = run('docker', [...compose, 'exec', '-T', 'gateway', 'node',
      'services/gateway/dist/fixed-world-smoke.js', '--chat-marker', marker]);
    const baselineEvidence = parseEvidence(baseline.stdout);
    assert.equal(baselineEvidence.hash, baselineEvidence.expected_hash);
    assert.equal(baselineEvidence.path_reached, true);
    assert.equal(baselineEvidence.tag_marker_verified, true);
    assert.equal(baselineEvidence.chat_marker, marker);

    let chatLogged = false;
    for (let attempt = 0; attempt < 20 && !chatLogged; attempt += 1) {
      const logs = run('docker', [...compose, 'logs', '--no-color', 'gateway']).output;
      chatLogged = logs.includes('minecraft.chat.received')
        && logs.includes('"username":"MC_Tester"')
        && logs.includes(`"message_sha256":"${markerHash}"`)
        && logs.includes(`"message_length":${Array.from(marker).length}`)
        && !logs.includes(`"message":"${marker}"`)
        && !logs.includes(marker);
      if (!chatLogged) delay(100);
    }
    assert.equal(chatLogged, true, 'Gateway did not log the tester chat marker');

    delay(CONNECTION_THROTTLE_BACKOFF_MS);
    const mutation = run('docker', [...compose, 'exec', '-T', 'gateway', 'node',
      'services/gateway/dist/fixed-world-smoke.js', '--mutate-log']);
    const mutatedEvidence = parseEvidence(mutation.stdout);
    assert.notEqual(mutatedEvidence.hash, baselineEvidence.hash);
    assert.equal(mutatedEvidence.observations.log_probe, 'minecraft:air');

    const reset = run('node', [
      'scripts/reset-fixed-world.mjs',
      '--project-name',
      projectName,
      '--no-build',
    ], { timeout: 720_000 });
    const resetEvidence = parseEvidence(reset.stdout);
    assert.equal(resetEvidence.hash, resetEvidence.expected_hash);
    assert.equal(resetEvidence.hash, baselineEvidence.hash);
  } catch (error) {
    primaryError = error;
  } finally {
    const down = run('docker', [...compose, 'down', '--volumes', '--remove-orphans', '--timeout', '30'], {
      expectSuccess: false,
      timeout: 120_000,
    });
    if (down.status !== 0) {
      cleanupErrors.push(new Error(`scoped fixed-world teardown failed:\n${down.output}`));
    }
    if (fixtureVolumeCreated) {
      const fixtureCleanup = run('docker', ['volume', 'rm', '--force', fixtureVolume], {
        expectSuccess: false,
      });
      if (fixtureCleanup.status !== 0) {
        cleanupErrors.push(new Error(`fixture recovery volume cleanup failed:\n${fixtureCleanup.output}`));
      }
    }
    cleanupErrors.push(...remainingProjectResourceErrors(projectName));
  }

  const errors = [...(primaryError ? [primaryError] : []), ...cleanupErrors];
  activeEnvironment = previousEnvironment;
  activeSecret = previousSecret;
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, 'fixed-world acceptance and scoped cleanup both failed');
  }
});
