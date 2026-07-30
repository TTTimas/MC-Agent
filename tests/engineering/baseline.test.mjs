import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function readRepositoryFile(relativePath) {
  return readFile(path.join(repositoryRoot, relativePath), 'utf8');
}

test('engineering baseline exposes the required monorepo layout', async () => {
  const requiredPaths = [
    'services/gateway/src/health.ts',
    'services/agent-core/src/agent_core/main.py',
    'apps/console/src/App.tsx',
    'packages/contracts',
    'infra/compose',
    'infra/paper',
    'tests/contract',
    'tests/integration',
    'tests/e2e',
    'docs/decisions',
  ];

  await Promise.all(requiredPaths.map((relativePath) => access(path.join(repositoryRoot, relativePath))));
});

test('engineering baseline provides reproducible check entry points', async () => {
  const packageJson = JSON.parse(await readRepositoryFile('package.json'));

  assert.deepEqual(packageJson.workspaces, ['services/gateway', 'apps/console', 'packages/*']);
  assert.equal(packageJson.scripts.clean, 'node scripts/clean-node.mjs');
  assert.equal(packageJson.scripts.typecheck, 'npm run typecheck --workspace=@mc-agent/gateway && npm run typecheck --workspace=@mc-agent/console');
  assert.equal(packageJson.scripts['build:workspaces'], 'npm run build --workspace=@mc-agent/contracts && npm run build --workspace=@mc-agent/gateway && npm run build:test --workspace=@mc-agent/console && npm run build --workspace=@mc-agent/console');
  assert.equal(packageJson.scripts.build, 'npm run clean && npm run build:workspaces');
  assert.equal(packageJson.scripts['test:node:built'], 'node --test tests/engineering/baseline.test.mjs tests/engineering/compose-baseline.test.mjs tests/engineering/fixed-world.test.mjs services/gateway/test/chat-log.test.mjs services/gateway/test/health.test.mjs services/gateway/test/reconnect.test.mjs services/gateway/test/fixed-world.test.mjs apps/console/test/app.test.mjs');
  assert.equal(packageJson.scripts['test:node'], 'npm run clean && npm run build:workspaces && npm run test:node:built');
  assert.equal(packageJson.scripts['test:compose:e2e'], 'node --test tests/e2e/compose-health.e2e.mjs');
  assert.equal(packageJson.scripts['test:world:e2e'], 'node --test tests/e2e/fixed-world.e2e.mjs');
  assert.equal(packageJson.scripts['world:reset'], 'node scripts/reset-fixed-world.mjs');
  assert.equal(packageJson.scripts['test:python'], 'python scripts/check-python-lock.py && python -m compileall -q services/agent-core/src && python -m unittest discover -s services/agent-core/tests -p test_*.py');
  assert.equal(packageJson.scripts['test:contracts'], 'npm run test --workspace=@mc-agent/contracts');
  assert.equal(packageJson.scripts.test, 'npm run test:contracts && npm run test:node && npm run test:python');
  assert.equal(packageJson.scripts.check, 'npm run check:structure && npm run check:secrets && npm run check:docs && npm run check:container && npm run check:ci && npm run audit:dependencies && npm run check --workspace=@mc-agent/contracts && npm run clean && npm run typecheck && npm run build:workspaces && npm run test:node:built && npm run test:python');
  await access(path.join(repositoryRoot, 'scripts/check-structure.mjs'));
  await access(path.join(repositoryRoot, 'scripts/clean-node.mjs'));
  await access(path.join(repositoryRoot, 'scripts/check-python-lock.py'));
});

test('node cleanup is fixed to repository build outputs and validates containment', async () => {
  await assert.doesNotReject(() => access(path.join(repositoryRoot, 'scripts/clean-node.mjs')));
  const cleanup = await readRepositoryFile('scripts/clean-node.mjs');

  for (const output of ['packages/contracts/dist', 'services/gateway/dist', 'apps/console/dist', 'apps/console/test-dist']) {
    assert.ok(cleanup.includes(`'${output}'`), `${output} must be an explicit cleanup target`);
  }
  assert.match(cleanup, /path\.relative/);
  assert.ok(cleanup.includes('relative.startsWith(`..${path.sep}`)'));
  assert.match(cleanup, /rm\(target, \{ recursive: true, force: true \}\)/);
});

test('console is a typed React application with a Vite TSX entry', async () => {
  const consolePackage = JSON.parse(await readRepositoryFile('apps/console/package.json'));
  const app = await readRepositoryFile('apps/console/src/App.tsx');
  await assert.doesNotReject(() => access(path.join(repositoryRoot, 'apps/console/src/main.tsx')));
  const main = await readRepositoryFile('apps/console/src/main.tsx');
  const index = await readRepositoryFile('apps/console/index.html');

  assert.equal(consolePackage.dependencies.react, '19.1.1');
  assert.equal(consolePackage.dependencies['react-dom'], '19.1.1');
  assert.match(consolePackage.devDependencies['@types/react'], /^\d+\.\d+\.\d+$/);
  assert.match(consolePackage.devDependencies['@types/react-dom'], /^\d+\.\d+\.\d+$/);
  assert.match(app, /<main>/);
  assert.match(app, /<h1>MC-Agent Console<\/h1>/);
  assert.match(main, /from 'react-dom\/client'/);
  assert.match(main, /createRoot\(root\)\.render\(<App \/>\)/);
  assert.match(index, /src="\/src\/main\.tsx"/);
});

test('npm lock resolves packages only from the official registry', async () => {
  const lock = await readRepositoryFile('package-lock.json');

  assert.doesNotMatch(lock, /registry\.npmmirror\.com/);
  assert.match(lock, /https:\/\/registry\.npmjs\.org\//);
});

test('Python lock records its generator and hashes every transitive pin', async () => {
  const pyproject = await readRepositoryFile('services/agent-core/pyproject.toml');
  const lock = await readRepositoryFile('services/agent-core/requirements.lock');
  const requirementMatches = [...lock.matchAll(/^([A-Za-z0-9_.-]+)==([^\s\\]+).*$/gm)];

  assert.match(pyproject, /generator = "uv==\d+\.\d+\.\d+"/);
  assert.match(pyproject, /command = "uv pip compile .*--universal .*--generate-hashes/);
  assert.match(pyproject, /"rfc3339-validator==0\.1\.4"/);
  assert.match(
    lock,
    /^rfc3339-validator==\d+\.\d+\.\d+ \\\r?\n(?:    --hash=sha256:[a-f0-9]{64}(?: \\\r?\n|\r?\n))+/m,
  );
  assert.ok(requirementMatches.length > 4, 'requirements.lock must contain transitive dependencies');
  for (let index = 0; index < requirementMatches.length; index += 1) {
    const start = requirementMatches[index].index;
    const end = requirementMatches[index + 1]?.index ?? lock.length;
    const block = lock.slice(start, end);
    assert.match(block, /--hash=sha256:[a-f0-9]{64}/, `${requirementMatches[index][1]} must include a SHA-256 hash`);
  }
});

test('contracts package is consumable after the root workspace build', async () => {
  const publicApi = await import('@mc-agent/contracts');

  assert.equal(typeof publicApi.roundTrip.task, 'function');
  assert.equal(typeof publicApi.parseCommandEnvelope, 'function');
});

test('console TypeScript configuration accepts TSX modules', async () => {
  const consoleTsconfig = JSON.parse(await readRepositoryFile('apps/console/tsconfig.json'));

  assert.equal(consoleTsconfig.compilerOptions.jsx, 'preserve');
});

test('engineering baseline locks runtimes and records version decision limits', async () => {
  const runtimeVersions = await readRepositoryFile('.tool-versions');
  const decision = await readRepositoryFile('docs/decisions/0001-runtime-compatibility.md');

  for (const runtime of ['nodejs', 'python', 'java', 'minecraft', 'paper', 'mineflayer']) {
    assert.match(runtimeVersions, new RegExp(`^${runtime} `, 'm'));
  }
  assert.match(decision, /https:\/\/registry\.npmjs\.org\/mineflayer\/4\.37\.1/);
  assert.match(decision, /https:\/\/fill\.papermc\.io\/v3\/projects\/paper\/versions\/1\.21\.4\/builds/);
  assert.match(decision, /User-Agent:/);
  assert.match(decision, /build `227`/);
  assert.match(decision, /3b7e16b9fc70365075ed08618e9686794137769d2538f3071c70a502472112cc/);
  assert.match(decision, /npm run test:compose:e2e/);
  assert.match(decision, /npm run test:world:e2e/);
  assert.match(decision, /Status: accepted for the M0 runtime and gameplay baseline\./);
});

test('runtime ADR records three explicit Minecraft compatibility decisions', async () => {
  const decision = await readRepositoryFile('docs/decisions/0001-runtime-compatibility.md');

  assert.match(decision, /## Candidate compatibility matrix/);
  assert.match(decision, /\| Locked baseline \| `1\.21\.4` \| `1\.21\.4` build `227` \| `4\.37\.1` \|/);
  assert.match(decision, /\| Rollback candidate \| `1\.21\.4` \| No Paper build selected \(do not deploy\) \| `4\.37\.1` \|/);
  assert.match(decision, /\| Not adopted \| Dynamic latest \(not pinned\) \| Dynamic latest \(not pinned\) \| `4\.37\.1` \|/);
  assert.doesNotMatch(decision, /\b(?:TBD|TODO)\b/);
});

test('runtime ADR verifies Mineflayer support from the exact npm artifact', async () => {
  const decision = await readRepositoryFile('docs/decisions/0001-runtime-compatibility.md');

  assert.match(decision, /npm view mineflayer@4\.37\.1 dist\.integrity dist\.tarball/);
  assert.match(decision, /npm pack mineflayer@4\.37\.1/);
  assert.match(decision, /createHash\('sha512'\)/);
  assert.match(decision, /package\/README\.md/);
});

test('runtime ADR artifact verification fails fast and safely cleans temporary files', async () => {
  const decision = await readRepositoryFile('docs/decisions/0001-runtime-compatibility.md');

  assert.match(decision, /set -eu/);
  assert.match(decision, /cleanup\(\)/);
  assert.match(decision, /trap cleanup EXIT HUP INT TERM/);
  assert.match(decision, /found=0/);
  assert.match(decision, /found=1/);
  assert.match(decision, /test "\$found" -eq 1/);
  assert.match(decision, /tar -xOf "\$archive" "\$readme" > "\$readme_path"/);
});

test('runtime ADR parses the declared Mineflayer range and numerically validates the target', async () => {
  const decision = await readRepositoryFile('docs/decisions/0001-runtime-compatibility.md');
  const scriptMatch = decision.match(
    /node - "\$readme_path" "\$target_version" <<'NODE'\r?\n([\s\S]*?)\r?\nNODE/,
  );

  assert.doesNotMatch(decision, /rg -n "Supports Minecraft\|1\\\.21\\\.4"/);
  assert.match(decision, /target_version="1\.21\.4"/);
  assert.ok(scriptMatch, 'ADR must embed an executable target-range validator');

  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'mc-agent-range-test-'));
  const readmePath = path.join(temporaryDirectory, 'README.md');
  const runValidator = (targetVersion) => spawnSync(
    process.execPath,
    ['-', readmePath, targetVersion],
    { encoding: 'utf8', input: scriptMatch[1] },
  );

  try {
    await writeFile(readmePath, '  * Supports Minecraft 1.8 to 1.21.11 (1.8, ...) <!--version-->\n');
    assert.equal(runValidator('1.21.4').status, 0, 'target inside the declared range must pass');
    assert.notEqual(runValidator('1.22.0').status, 0, 'target above the declared range must fail');

    await writeFile(readmePath, 'Minecraft versions vary by server\n');
    assert.notEqual(runValidator('1.21.4').status, 0, 'an unparseable declaration must fail');
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test('each service has a minimal health implementation and local test', async () => {
  const gatewayHealth = await readRepositoryFile('services/gateway/src/health.ts');
  const gatewayTest = await readRepositoryFile('services/gateway/test/health.test.mjs');
  const coreHealth = await readRepositoryFile('services/agent-core/src/agent_core/main.py');
  const coreTest = await readRepositoryFile('services/agent-core/tests/test_health.py');

  assert.match(gatewayHealth, /health/);
  assert.match(gatewayTest, /health/);
  assert.match(coreHealth, /health/);
  assert.match(coreTest, /health/);
});

test('collaboration rules use role placeholders and no fabricated owners', async () => {
  const codeowners = await readRepositoryFile('CODEOWNERS');
  const contributing = await readRepositoryFile('CONTRIBUTING.md');
  const agents = await readRepositoryFile('AGENTS.md');

  assert.match(codeowners, /@role-/);
  assert.match(codeowners, /平台.*映射/);
  assert.match(contributing, /Conventional Commits/);
  assert.match(agents, /资深的软件开发工程师/);
});
