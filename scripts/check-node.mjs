import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(root, file), 'utf8');
const sourceFiles = [
  'services/gateway/src/health.ts',
  'apps/console/src/App.tsx',
];

for (const file of sourceFiles) {
  const source = await read(file);
  assert.ok(source.endsWith('\n'), `${file} must end with a newline`);
  assert.ok(!/[ \t]+$/m.test(source), `${file} has trailing whitespace`);
  assert.ok(!source.includes('any'), `${file} must not use implicit any`);
}

console.log(`node static check passed (${sourceFiles.length} files)`);
