import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowRoot = path.join(repositoryRoot, '.github', 'workflows');
const commitSha = /^[0-9a-f]{40}$/;

async function workflowFiles() {
  let entries;
  try {
    entries = await readdir(workflowRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile() && /\.(?:ya?ml)$/i.test(entry.name))
    .map((entry) => path.join(workflowRoot, entry.name));
}

async function main() {
  const files = await workflowFiles();
  assert.ok(files.length > 0, 'at least one GitHub Actions workflow is required');
  const contents = await Promise.all(files.map((file) => readFile(file, 'utf8')));
  const source = contents.join('\n');

  assert.match(source, /^permissions:\r?\n(?:  [^\r\n]+\r?\n)*  contents:\s*read\s*$/m,
    'workflow must grant only the required read permission');
  assert.doesNotMatch(source, /^\s+(?:id-token|packages|pull-requests|actions|contents):\s*(?:write|write-all|none)\s*$/m,
    'workflow must not grant write or broad permissions');

  const uses = [...source.matchAll(/^\s*uses:\s*([^\s#]+)\s*$/gm)].map((match) => match[1]);
  assert.ok(uses.length > 0, 'workflow must use an official GitHub Action for checkout/runtime setup');
  for (const reference of uses) {
    const separator = reference.lastIndexOf('@');
    assert.ok(separator > 0, `action reference must include a commit SHA: ${reference}`);
    const owner = reference.slice(0, separator);
    const revision = reference.slice(separator + 1);
    assert.match(owner, /^actions\//, `only official actions are allowed: ${reference}`);
    assert.match(revision, commitSha, `action must be pinned to a full commit SHA: ${reference}`);
  }

  assert.match(source, /npm\s+ci\b/, 'CI must install the locked Node dependency graph');
  assert.match(source, /npm\s+run\s+check\b/, 'CI must run the repository quality gate');
  assert.match(source, /pip\s+install[^\r\n]*requirements\.lock/, 'CI must install the locked Python graph');
  assert.match(source, /workflow_dispatch:/, 'CI must support a manual run');
  assert.match(source, /schedule:\s*\r?\n\s*-\s*cron:/, 'CI must include a scheduled run');
  assert.match(source, /cron:\s*["']?[^"']+\s+\*\s+\*\s+\*\s*["']?/, 'CI schedule must run daily');
  assert.match(source, /test:compose:e2e/, 'CI must run Compose acceptance');
  assert.match(source, /test:world:e2e/, 'CI must run fixed-world acceptance');
  assert.match(source, /POSTGRES_PASSWORD=.*GITHUB_ENV/, 'CI must generate an ephemeral runtime credential');
  const e2eSources = await Promise.all([
    readFile(path.join(repositoryRoot, 'tests/e2e/compose-health.e2e.mjs'), 'utf8'),
    readFile(path.join(repositoryRoot, 'tests/e2e/fixed-world.e2e.mjs'), 'utf8'),
    readFile(path.join(repositoryRoot, 'scripts/reset-fixed-world.mjs'), 'utf8'),
  ]);
  assert.ok(e2eSources.every((content) => content.includes('scripts/compose.mjs')),
    'all Compose E2E/reset entry points must use the fail-closed wrapper');
  assert.match(source, /AUDIT_ONLINE:\s*["']?1["']?/, 'CI must explicitly opt into the online npm audit policy');
  assert.match(source, /workflow_dispatch:/, 'CI must support an explicit manual run');
  assert.match(source, /schedule:/, 'CI must include a periodic dependency/security run');
  assert.match(source, /actions\/setup-node@[0-9a-f]{40}[\s\S]*?node-version:\s*22\.12\.0/,
    'CI must pin the Node.js compatibility baseline');
  assert.match(source, /actions\/setup-python@[0-9a-f]{40}[\s\S]*?python-version:\s*3\.11/,
    'CI must pin the Python compatibility baseline');
  assert.doesNotMatch(source, /(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|QWEN_API_KEY|LANGCHAIN_API_KEY|LANGSMITH_API_KEY)/i,
    'CI must not inject real LLM or tracing credentials');
  assert.doesNotMatch(source, /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/, 'CI must not contain an API token');
  process.stdout.write(`CI workflow check passed (${files.length} workflow file${files.length === 1 ? '' : 's'})\n`);
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
