import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const composeFile = path.join(repositoryRoot, 'infra/compose/compose.yaml');
const PROJECT_NAME_PATTERN = /^mc-agent-m0(?:-[a-z0-9]+)*$/;
const RUNTIME_SECRET_PATTERN = /^[A-Za-z0-9_-]{43,}$/;
let runtimeEnvironment = process.env;
let runtimeSecret;

function parseOptions(arguments_) {
  const options = { projectName: 'mc-agent-m0', build: true };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--project-name') {
      const projectName = arguments_[index + 1];
      if (!projectName || projectName.startsWith('--')) {
        throw new Error('--project-name requires a value');
      }
      options.projectName = projectName;
      index += 1;
    } else if (argument === '--no-build') {
      options.build = false;
    } else {
      throw new Error(`unknown argument: ${argument}`);
    }
  }

  if (options.projectName.length > 63 || !PROJECT_NAME_PATTERN.test(options.projectName)) {
    throw new Error(
      'project name must match ^mc-agent-m0(?:-[a-z0-9]+)*$ and be at most 63 characters',
    );
  }
  return options;
}

function run(command, args, options = {}) {
  if (command === 'docker' && args[0] === 'compose') {
    command = process.execPath;
    args = ['scripts/compose.mjs', ...args.slice(1)];
  }
  const { env = runtimeEnvironment, secret = runtimeSecret } = options;
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    timeout: options.timeout ?? 600_000,
    env,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const safeOutput = secret ? output.replaceAll(secret, '[REDACTED]') : output;
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed:\n${safeOutput}`);
  return {
    ...result,
    stdout: (result.stdout ?? '').replaceAll(secret ?? '\u0000', secret ? '[REDACTED]' : ''),
    stderr: (result.stderr ?? '').replaceAll(secret ?? '\u0000', secret ? '[REDACTED]' : ''),
    output: safeOutput,
  };
}

function findPaperDataVolume(projectName) {
  const volumes = run('docker', [
    'volume',
    'ls',
    '--filter',
    `label=com.docker.compose.project=${projectName}`,
    '--filter',
    'label=com.docker.compose.volume=paper_data',
    '--format',
    '{{.Name}}',
  ]).stdout.split(/\r?\n/).filter(Boolean);
  if (volumes.length > 1) {
    throw new Error(`refusing to remove multiple paper_data volumes: ${volumes.join(', ')}`);
  }
  if (volumes.length === 0) return null;

  const expectedVolume = `${projectName}_paper_data`;
  if (volumes[0] !== expectedVolume) {
    throw new Error(`refusing unexpected paper_data volume: ${volumes[0]}`);
  }
  return volumes[0];
}

function findPostgresDataVolume(projectName) {
  const volumes = run('docker', [
    'volume', 'ls',
    '--filter', `label=com.docker.compose.project=${projectName}`,
    '--filter', 'label=com.docker.compose.volume=postgres_data',
    '--format', '{{.Name}}',
  ]).stdout.split(/\r?\n/).filter(Boolean);
  if (volumes.length > 1) throw new Error(`refusing multiple postgres_data volumes: ${volumes.join(', ')}`);
  if (volumes.length === 0) return null;
  const expectedVolume = `${projectName}_postgres_data`;
  if (volumes[0] !== expectedVolume) throw new Error(`refusing unexpected postgres_data volume: ${volumes[0]}`);
  return volumes[0];
}

function main() {
  const options = parseOptions(process.argv.slice(2));
  const paperDataVolume = findPaperDataVolume(options.projectName);
  const existingPostgresDataVolume = findPostgresDataVolume(options.projectName);
  if (!process.env.POSTGRES_PASSWORD && (paperDataVolume || existingPostgresDataVolume)) {
    throw new Error('POSTGRES_PASSWORD is required when resetting a project with persistent data volumes');
  }
  runtimeSecret = process.env.POSTGRES_PASSWORD || randomBytes(32).toString('base64url');
  if (!RUNTIME_SECRET_PATTERN.test(runtimeSecret)) {
    throw new Error('POSTGRES_PASSWORD must be a temporary high-entropy value (at least 32 random bytes)');
  }
  runtimeEnvironment = { ...process.env, POSTGRES_PASSWORD: runtimeSecret };
  const compose = [
    'compose',
    '--project-name',
    options.projectName,
    '--file',
    composeFile,
  ];

  run('docker', [...compose, 'config']);
  run('docker', [...compose, 'stop', '--timeout', '30', 'agent-core', 'gateway', 'paper-ingress', 'paper']);
  run('docker', [...compose, 'rm', '--force', '--stop', 'agent-core', 'gateway', 'paper-ingress', 'paper']);

  const confirmedPaperDataVolume = findPaperDataVolume(options.projectName);
  if (confirmedPaperDataVolume !== paperDataVolume) {
    throw new Error('paper_data volume changed while services were stopping; refusing reset');
  }
  if (confirmedPaperDataVolume) {
    run('docker', ['volume', 'rm', confirmedPaperDataVolume]);
  }

  const upArguments = [...compose, 'up', '--detach', '--wait', '--wait-timeout', '420'];
  if (options.build) upArguments.push('--build');
  upArguments.push('paper', 'paper-ingress', 'gateway', 'agent-core');
  run('docker', upArguments, { timeout: 720_000 });

  const smoke = run('docker', [
    ...compose,
    'exec',
    '-T',
    'gateway',
    'node',
    'services/gateway/dist/fixed-world-smoke.js',
  ]);
  process.stdout.write(smoke.stdout);
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
}
