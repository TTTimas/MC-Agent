import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PAPER_SHA256 = '3b7e16b9fc70365075ed08618e9686794137769d2538f3071c70a502472112cc';

async function readRepositoryFile(relativePath) {
  return readFile(path.join(repositoryRoot, relativePath), 'utf8');
}

function occurrences(text, expression) {
  return [...text.matchAll(expression)].length;
}

function serviceBlock(compose, service) {
  const match = compose.match(new RegExp(`^  ${service}:\\r?\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:\\r?$)`, 'm'));
  assert.ok(match, `${service} service block must exist`);
  return match[0];
}

test('Compose defines the five M0 services and isolated Paper ingress with health-gated startup', async () => {
  const compose = await readRepositoryFile('infra/compose/compose.yaml');

  for (const service of ['paper', 'gateway', 'agent-core', 'postgres', 'redis']) {
    assert.match(compose, new RegExp(`^  ${service}:$`, 'm'), `${service} service must be declared`);
  }
  assert.ok(occurrences(compose, /^    healthcheck:$/gm) >= 5, 'every service must declare a healthcheck');
  assert.ok(occurrences(compose, /condition: service_healthy/g) >= 5, 'dependency edges must wait for health');
  assert.ok(occurrences(compose, /^    restart: unless-stopped$/gm) >= 5, 'every service must restart unless stopped');
  assert.ok(occurrences(compose, /^      resources:$/gm) >= 5, 'every service must declare resource limits');
  assert.ok(occurrences(compose, /^    read_only: true$/gm) >= 3, 'application and Paper roots must be read-only');
  assert.ok(occurrences(compose, /^    user: "[1-9][0-9]*:[1-9][0-9]*"$/gm) >= 3, 'application and Paper services must be non-root');
  assert.doesNotMatch(compose, /:latest(?:\s|$)/m);
});

test('privileged-facing application services drop Linux capabilities and forbid privilege escalation', async () => {
  const compose = await readRepositoryFile('infra/compose/compose.yaml');

  for (const service of ['paper', 'paper-ingress', 'gateway', 'agent-core']) {
    const block = serviceBlock(compose, service);
    assert.match(block, /^    cap_drop:\r?\n      - ALL$/m, `${service} must drop all capabilities`);
    assert.match(
      block,
      /^    security_opt:\r?\n      - no-new-privileges:true$/m,
      `${service} must set no-new-privileges`,
    );
  }
});

test('Compose exposes only loopback Paper and enforces game/control/data network boundaries', async () => {
  const compose = await readRepositoryFile('infra/compose/compose.yaml');

  assert.match(compose, /127\.0\.0\.1:\$\{PAPER_PORT:-25565\}:25565/);
  assert.equal(occurrences(compose, /^    ports:$/gm), 1, 'only Paper may publish a host port');
  for (const network of ['game', 'control', 'data']) {
    assert.match(compose, new RegExp(`^  ${network}:$`, 'm'));
  }
  assert.ok(occurrences(compose, /^    internal: true$/gm) >= 3, 'all service networks must be private');
  assert.match(compose, /^  paper-ingress:$/m);
  assert.match(compose, /^  ingress:\r?\n    driver: bridge$/m);
  assert.match(compose, /paper_data:/);
  assert.match(compose, /postgres_data:/);
  assert.match(compose, /redis_data:/);
});

test('Paper build is Java 21, immutable, checksum-verified, and carries accepted EULA', async () => {
  const [dockerfile, entrypoint, eula] = await Promise.all([
    readRepositoryFile('infra/paper/Dockerfile'),
    readRepositoryFile('infra/paper/entrypoint.sh'),
    readRepositoryFile('infra/paper/eula.txt'),
  ]);

  assert.match(dockerfile, /^FROM [^\s]+:21[^\s]*@sha256:[a-f0-9]{64}/m);
  assert.match(dockerfile, new RegExp(`https://fill-data\\.papermc\\.io/v1/objects/${PAPER_SHA256}/`));
  assert.match(dockerfile, new RegExp(PAPER_SHA256));
  assert.match(dockerfile, /User-Agent:/);
  assert.match(dockerfile, /sha256sum --check/);
  assert.doesNotMatch(dockerfile, /\b(?:latest|jq)\b/i);
  assert.match(entrypoint, /exec java .* -jar \/opt\/paper\/paper\.jar .*nogui/);
  assert.equal(eula.trim(), 'eula=true');
});

test('Gateway and Core containers run real built servers with liveness and readiness', async () => {
  const [gatewayDockerfile, gatewayServer, coreDockerfile, coreMain] = await Promise.all([
    readRepositoryFile('services/gateway/Dockerfile'),
    readRepositoryFile('services/gateway/src/server.ts'),
    readRepositoryFile('services/agent-core/Dockerfile'),
    readRepositoryFile('services/agent-core/src/agent_core/main.py'),
  ]);

  assert.match(gatewayDockerfile, /^FROM [^\s]+@sha256:[a-f0-9]{64}/m);
  assert.match(gatewayDockerfile, /node.*dist\/server\.js/);
  assert.match(gatewayServer, /createServer/);
  assert.match(gatewayServer, /createBot/);
  assert.match(gatewayServer, /dispose:[\s\S]*\.quit\(reason\)/);
  assert.equal(occurrences(gatewayServer, /\.quit\(/g), 1, 'Bot shutdown must flow through one dispose hook');
  assert.match(gatewayServer, /\/healthz/);
  assert.match(gatewayServer, /\/readyz/);
  assert.match(coreDockerfile, /^FROM [^\s]+@sha256:[a-f0-9]{64}/m);
  assert.match(coreDockerfile, /uvicorn/);
  assert.match(coreDockerfile, /agent_core\.main:app/);
  assert.match(coreMain, /FastAPI/);
  assert.match(coreMain, /@app\.get\(\"\/healthz\"/);
  assert.match(coreMain, /@app\.get\(\"\/readyz\"/);

  for (const content of [gatewayDockerfile, gatewayServer, coreDockerfile, coreMain]) {
    assert.doesNotMatch(content, /\b(?:sleep infinity|tail -f|placeholder)\b/i);
  }
});

test('Gateway runtime installs only its production dependency closure', async () => {
  const [dockerfile, gatewayPackage] = await Promise.all([
    readRepositoryFile('services/gateway/Dockerfile'),
    readRepositoryFile('services/gateway/package.json').then(JSON.parse),
  ]);

  assert.match(dockerfile, /npm ci .*--omit=dev.*--workspace=@mc-agent\/gateway/);
  assert.doesNotMatch(
    dockerfile,
    /COPY --from=build [^\r\n]*\/workspace\/node_modules [^\r\n]*\.\/node_modules/,
    'runtime must not copy the build stage dependency tree',
  );
  assert.equal(gatewayPackage.devDependencies['@types/node'], '22.10.2');
});

test('runtime images and Paper provenance are pinned and auditable', async () => {
  const [compose, decision, operations] = await Promise.all([
    readRepositoryFile('infra/compose/compose.yaml'),
    readRepositoryFile('docs/decisions/0001-runtime-compatibility.md'),
    readRepositoryFile('docs/operations/compose-baseline.md'),
  ]);

  assert.ok(occurrences(compose, /image: [^\s]+@sha256:[a-f0-9]{64}/g) >= 2, 'PostgreSQL and Redis must use image digests');
  assert.match(decision, /https:\/\/fill\.papermc\.io\/v3\/projects\/paper\/versions\/1\.21\.4\/builds/);
  assert.match(decision, /User-Agent:/);
  assert.match(decision, new RegExp(PAPER_SHA256));
  assert.doesNotMatch(decision, /api\.papermc\.io\/v2/);
  assert.match(operations, /Tag.*Digest/is);
  assert.match(operations, /controlled update/i);
  assert.match(operations, /(?:docker compose|npm run compose).*up --build --wait/i);
});

test('build context and Git ignore jars, worlds, databases, logs, environments, and secrets', async () => {
  const [dockerignore, gitignore] = await Promise.all([
    readRepositoryFile('.dockerignore'),
    readRepositoryFile('.gitignore'),
  ]);

  for (const pattern of ['*.jar', 'world', 'logs', '.env', '*.pem', '*.key']) {
    assert.ok(dockerignore.includes(pattern), `.dockerignore must cover ${pattern}`);
  }
  for (const pattern of ['*.jar', 'world', 'logs', '.env', '*.pem', '*.key']) {
    assert.ok(gitignore.includes(pattern), `.gitignore must cover ${pattern}`);
  }
  assert.match(gitignore, /!infra\/paper\/eula\.txt/);
});

test('dynamic acceptance cannot silently skip Docker and always scopes teardown', async () => {
  const e2ePath = path.join(repositoryRoot, 'tests/e2e/compose-health.e2e.mjs');
  await access(e2ePath);
  const e2e = await readFile(e2ePath, 'utf8');

  assert.doesNotMatch(e2e, /\.skip|SKIP|process\.env.*COMPOSE/i);
  assert.match(e2e, /finally/);
  assert.match(e2e, /--project-name/);
  assert.match(e2e, /down.*--volumes.*--remove-orphans/s);
  assert.match(e2e, /up.*--build.*--wait/s);
  assert.doesNotMatch(e2e, /1\.1\.1\.1/, 'Internet reachability is not proof of Docker network isolation');
  assert.match(e2e, /docker.*network.*inspect/is);
  assert.match(e2e, /\.Internal/);
  assert.match(e2e, /AggregateError/);
  for (const command of [
    /\['ps', '-a', '--filter', `label=com\.docker\.compose\.project=/,
    /\['network', 'ls', '--filter', `label=com\.docker\.compose\.project=/,
    /\['volume', 'ls', '--filter', `label=com\.docker\.compose\.project=/,
  ]) {
    assert.match(e2e, command, 'cleanup must inspect every resource type by project label');
  }
});
