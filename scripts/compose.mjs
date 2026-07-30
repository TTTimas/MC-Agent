import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const secretPattern = /^[A-Za-z0-9_-]{43,}$/;
const noSecretCommands = new Set([
  'down',
  'events',
  'images',
  'logs',
  'port',
  'ps',
  'stop',
  'version',
]);
const composeCommands = new Set([
  ...noSecretCommands,
  'build',
  'config',
  'create',
  'exec',
  'kill',
  'pause',
  'pull',
  'push',
  'restart',
  'rm',
  'run',
  'start',
  'top',
  'unpause',
  'up',
  'wait',
  'watch',
]);

function firstComposeCommand(arguments_) {
  return arguments_.find((argument) => composeCommands.has(argument.toLowerCase()))?.toLowerCase();
}

function redact(text, secret) {
  return secret ? text.replaceAll(secret, '[REDACTED]') : text;
}

function main() {
  const arguments_ = process.argv.slice(2);
  const command = firstComposeCommand(arguments_);
  const secret = process.env.POSTGRES_PASSWORD;
  if (!command) throw new Error('usage: npm run compose -- [global options] <docker compose command> [options]');
  if (!noSecretCommands.has(command) && !secretPattern.test(secret ?? '')) {
    throw new Error(
      'POSTGRES_PASSWORD must be a temporary high-entropy value (at least 32 random bytes); refusing Compose invocation',
    );
  }

  const result = spawnSync('docker', ['compose', ...arguments_], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    env: process.env,
    stdio: 'pipe',
  });
  const stdout = redact(result.stdout ?? '', secret);
  const stderr = redact(result.stderr ?? '', secret);
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

try {
  main();
} catch (error) {
  process.stderr.write(`compose wrapper failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
