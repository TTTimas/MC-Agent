import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cp,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import $RefParser from '@apidevtools/json-schema-ref-parser';

const contractsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaRoot = path.join(contractsRoot, 'schemas', 'v1');
const checkedInRoot = path.join(contractsRoot, 'generated');
const checkMode = process.argv.includes('--check');
const typeNames = [
  'command-envelope',
  'event-envelope',
  'observation-snapshot',
  'task',
  'task-step',
  'tool-execution',
  'error-response',
];

function pascalCase(value) {
  return value
    .split('-')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

async function generate(outputRoot) {
  const typescriptRoot = path.join(outputRoot, 'typescript');
  const pythonRoot = path.join(outputRoot, 'python');
  await mkdir(typescriptRoot, { recursive: true });
  await mkdir(pythonRoot, { recursive: true });

  const quicktypeCli = fileURLToPath(import.meta.resolve('quicktype'));
  for (const typeName of typeNames) {
    const schemaPath = path.join(schemaRoot, `${typeName}.schema.json`);
    const quicktypeSchemaPath = path.join(outputRoot, `${typeName}.bundled.schema.json`);
    const dereferencedSchema = await $RefParser.dereference(schemaPath);
    await writeFile(
      quicktypeSchemaPath,
      `${JSON.stringify(dereferencedSchema, null, 2)}\n`,
      'utf8',
    );
    const typescriptPath = path.join(typescriptRoot, `${typeName}.ts`);
    const generatedTypescript = spawnSync(
      process.execPath,
      [
        quicktypeCli,
        '--src-lang',
        'schema',
        '--lang',
        'typescript',
        '--no-date-times',
        '--top-level',
        pascalCase(typeName),
        '--src',
        quicktypeSchemaPath,
        '--out',
        typescriptPath,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(
      generatedTypescript.status,
      0,
      `quicktype 23.2.6 TypeScript generation failed for ${typeName}:\n` +
        `${generatedTypescript.error?.message ?? generatedTypescript.stderr}`,
    );
    const typescript = (await readFile(typescriptPath, 'utf8')).replaceAll(
      '\r\n',
      '\n',
    );
    await writeFile(typescriptPath, typescript, 'utf8');

    const pythonPath = path.join(pythonRoot, `${typeName.replaceAll('-', '_')}.py`);
    const generated = spawnSync(
      process.execPath,
      [
        quicktypeCli,
        '--src-lang',
        'schema',
        '--lang',
        'python',
        '--no-date-times',
        '--top-level',
        pascalCase(typeName),
        '--src',
        quicktypeSchemaPath,
        '--out',
        pythonPath,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(
      generated.status,
      0,
      `quicktype 23.2.6 Python generation failed for ${typeName}:\n` +
        `${generated.error?.message ?? generated.stderr}`,
    );
    const python = (await readFile(pythonPath, 'utf8')).replaceAll('\r\n', '\n');
    await writeFile(pythonPath, python, 'utf8');
    await rm(quicktypeSchemaPath);
  }
}

async function listFiles(root, prefix = '') {
  const files = [];
  for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    if (entry.name === '__pycache__' || entry.name.endsWith('.pyc')) {
      continue;
    }
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(root, relative)));
    } else {
      files.push(relative);
    }
  }
  return files.sort();
}

async function assertDirectoriesEqual(actualRoot, expectedRoot) {
  const actualFiles = await listFiles(actualRoot);
  const expectedFiles = await listFiles(expectedRoot);
  assert.deepEqual(
    actualFiles,
    expectedFiles,
    'generated file list drifted; run npm run generate --workspace=@mc-agent/contracts',
  );
  for (const relative of actualFiles) {
    assert.equal(
      await readFile(path.join(actualRoot, relative), 'utf8'),
      await readFile(path.join(expectedRoot, relative), 'utf8'),
      `${relative} drifted; run npm run generate --workspace=@mc-agent/contracts`,
    );
  }
}

if (checkMode) {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'mc-agent-contracts-'));
  try {
    await generate(temporaryRoot);
    await assertDirectoriesEqual(temporaryRoot, checkedInRoot);
    console.log(`generated contract artifacts are current (${typeNames.length * 2} files)`);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
} else {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'mc-agent-contracts-'));
  try {
    await generate(temporaryRoot);
    await rm(checkedInRoot, { recursive: true, force: true });
    await cp(temporaryRoot, checkedInRoot, { recursive: true });
    console.log(`generated contract artifacts (${typeNames.length * 2} files)`);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}
