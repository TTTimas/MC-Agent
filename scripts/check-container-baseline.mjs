import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => readFile(path.join(repositoryRoot, relativePath), 'utf8');

const [compose, gatewayDockerfile, coreDockerfile, paperDockerfile] = await Promise.all([
  read('infra/compose/compose.yaml'),
  read('services/gateway/Dockerfile'),
  read('services/agent-core/Dockerfile'),
  read('infra/paper/Dockerfile'),
]);

assert.match(compose, /Docker Desktop's local Compose secret provider cannot stage[\s\S]*read-only service/,
  'the Core writable-root compatibility exception must remain documented in Compose');

assert.doesNotMatch(compose, /^\s+POSTGRES_PASSWORD:/m);
assert.match(compose, /^secrets:\r?\n  postgres_password:\r?\n    environment: POSTGRES_PASSWORD$/m);
assert.ok(
  [...compose.matchAll(/POSTGRES_PASSWORD_FILE: \/run\/secrets\/postgres_password/g)].length === 2,
  'Core and PostgreSQL must consume the runtime secret file',
);
assert.ok(
  [...compose.matchAll(/^      - postgres_password$/gm)].length === 2,
  'Core and PostgreSQL must mount the runtime secret',
);
for (const dockerfile of [gatewayDockerfile, coreDockerfile, paperDockerfile]) {
  assert.doesNotMatch(dockerfile, /COPY[^\r\n]*(?:\.env|secrets?\/|\.pem|\.key|\.p12|\.pfx)/i);
  assert.doesNotMatch(dockerfile, /^(?:ARG|ENV)\s+[A-Za-z0-9_]*(?:PASSWORD|TOKEN|SECRET|API_KEY)/im);
  assert.match(dockerfile, /^FROM [^\s]+@sha256:[a-f0-9]{64}/m);
}
for (const service of ['paper', 'paper-ingress', 'gateway', 'agent-core']) {
  const block = compose.match(new RegExp(`^  ${service}:\\r?\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:\\r?$)`, 'm'))?.[0];
  assert.ok(block, `${service} service is missing`);
  assert.match(block, /^    cap_drop:\r?\n      - ALL$/m);
  assert.match(block, /^    security_opt:\r?\n      - no-new-privileges:true$/m);
}
assert.match(compose, /127\.0\.0\.1:\$\{PAPER_PORT:-25565\}:25565/);
assert.ok([...compose.matchAll(/^    internal: true$/gm)].length >= 3);

process.stdout.write('container and Compose misconfiguration check passed\n');
