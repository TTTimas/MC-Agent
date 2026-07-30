import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function readRepositoryFile(relativePath) {
  return readFile(path.join(repositoryRoot, relativePath), 'utf8');
}

function runNode(script, args = [], options = {}) {
  return spawnSync(process.execPath, [path.join(repositoryRoot, script), ...args], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    env: options.env ?? process.env,
  });
}

function serviceBlock(compose, service) {
  const match = compose.match(new RegExp(`^  ${service}:\\r?\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:\\r?$)`, 'm'));
  assert.ok(match, `${service} service block must exist`);
  return match[0];
}

test('PostgreSQL credential is a runtime Compose secret and never a raw service environment value', async () => {
  const compose = await readRepositoryFile('infra/compose/compose.yaml');
  const core = serviceBlock(compose, 'agent-core');
  const postgres = serviceBlock(compose, 'postgres');

  assert.match(compose, /^secrets:\r?\n  postgres_password:\r?\n    environment: POSTGRES_PASSWORD$/m);
  assert.match(core, /POSTGRES_PASSWORD_FILE: \/run\/secrets\/postgres_password/);
  assert.match(postgres, /POSTGRES_PASSWORD_FILE: \/run\/secrets\/postgres_password/);
  assert.match(core, /^    secrets:\r?\n      - postgres_password$/m);
  assert.match(postgres, /^    secrets:\r?\n      - postgres_password$/m);
  assert.doesNotMatch(core, /^\s+POSTGRES_PASSWORD:/m);
  assert.doesNotMatch(postgres, /^\s+POSTGRES_PASSWORD:/m);
  assert.doesNotMatch(compose, /local-compose-only/);
});

test('repository and build context ignore environment, secret, certificate, and key material', async () => {
  const [gitignore, dockerignore, environmentExample] = await Promise.all([
    readRepositoryFile('.gitignore'),
    readRepositoryFile('.dockerignore'),
    readRepositoryFile('.env.example'),
  ]);

  for (const pattern of ['.env', 'secrets/', '*.secret', '*.pem', '*.key', '*.p12', '*.pfx', '*.crt']) {
    assert.ok(gitignore.includes(pattern), `.gitignore must cover ${pattern}`);
    assert.ok(dockerignore.includes(pattern), `.dockerignore must cover ${pattern}`);
  }
  assert.match(environmentExample, /^POSTGRES_PASSWORD=<generated-at-runtime>$/m);
  assert.doesNotMatch(environmentExample, /(?:password|secret|credential)[-_]?[a-z0-9]{8,}/i);
});

test('local secret scanner rejects a tracked-like credential without echoing it', async () => {
  const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'mc-agent-secret-scan-'));
  const fixturePath = path.join(fixtureRoot, 'leak.env');
  const leakedValue = ['m0', '-fixture-', 'credential-', 'f5b624d991af'].join('');
  try {
    await writeFile(fixturePath, `POSTGRES_PASSWORD=${leakedValue}\n`, 'utf8');
    const result = runNode('scripts/check-secrets.mjs', ['--paths', fixturePath]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /leak\.env:1.*assignment-secret/);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(leakedValue));
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test('local secret scanner accepts placeholders, identifiers, and hashes', async () => {
  const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'mc-agent-secret-scan-'));
  const fixturePath = path.join(fixtureRoot, 'safe.txt');
  try {
    await writeFile(
      fixturePath,
      [
        'POSTGRES_PASSWORD=<generated-at-runtime>',
        'POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password',
        'schema field: access_token',
        `sha256:${'a'.repeat(64)}`,
      ].join('\n'),
      'utf8',
    );
    const result = runNode('scripts/check-secrets.mjs', ['--paths', fixturePath]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test('local secret scanner rejects a naked credential assignment', async () => {
  const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'mc-agent-secret-scan-'));
  const fixturePath = path.join(fixtureRoot, 'naked.env');
  try {
    await writeFile(fixturePath, 'POSTGRES_PASSWORD=plain-text-credential\n', 'utf8');
    const result = runNode('scripts/check-secrets.mjs', ['--paths', fixturePath]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /assignment-secret/);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test('security, documentation, container, and CI gates are executable from the root check', async () => {
  const rootPackage = JSON.parse(await readRepositoryFile('package.json'));

  for (const [name, script] of [
    ['check:secrets', 'scripts/check-secrets.mjs'],
    ['check:docs', 'scripts/check-docs.mjs'],
    ['check:container', 'scripts/check-container-baseline.mjs'],
    ['check:ci', 'scripts/check-ci.mjs'],
    ['audit:dependencies', 'scripts/check-npm-audit.mjs'],
  ]) {
    assert.match(rootPackage.scripts[name], new RegExp(script.replaceAll('.', '\\.')));
    assert.match(rootPackage.scripts.check, new RegExp(`npm run ${name.replace(':', '\\:')}`));
  }
  assert.match(rootPackage.scripts.compose, /scripts\/compose\.mjs/);
});

test('security runbook is indexed and distinguishes current from future secrets', async () => {
  const [runbook, index] = await Promise.all([
    readRepositoryFile('docs/operations/security-baseline.md'),
    readRepositoryFile('docs/README.md'),
  ]);

  assert.match(index, /operations\/security-baseline\.md/);
  assert.match(runbook, /POSTGRES_PASSWORD/);
  for (const futureSecret of ['Gateway service token', 'Console token', 'LLM API key', 'LangSmith']) {
    assert.match(runbook, new RegExp(futureSecret, 'i'));
  }
  assert.match(runbook, /未接线/);
  assert.match(runbook, /允许名单/);
  assert.match(runbook, /offline-mode/);
  assert.match(runbook, /轮换/);
  assert.match(runbook, /应急/);
  assert.match(runbook, /CRITICAL/);
});

test('CI workflow is structurally validated and pins every action to a commit', () => {
  const result = runNode('scripts/check-ci.mjs');
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});

test('Compose wrapper fails closed when the runtime secret is absent', () => {
  const env = { ...process.env };
  delete env.POSTGRES_PASSWORD;
  const result = runNode('scripts/compose.mjs', ['--file', 'infra/compose/compose.yaml', 'config'], { env });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /POSTGRES_PASSWORD.*high-entropy/i);
});
