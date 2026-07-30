import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const contractsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaRoot = path.join(contractsRoot, 'schemas', 'v1');
const examplesRoot = path.join(contractsRoot, 'examples', 'v1');
const maxSafeInteger = Number.MAX_SAFE_INTEGER;

const canonicalTypes = [
  'command-envelope',
  'event-envelope',
  'observation-snapshot',
  'task',
  'task-step',
  'tool-execution',
  'error-response',
];

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalJson);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]),
    );
  }
  return value;
}

function pascalCase(value) {
  return value
    .split('-')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function camelCase(value) {
  const pascal = pascalCase(value);
  return pascal[0].toLowerCase() + pascal.slice(1);
}

function collectIntegerConstraints(value, location = '#', constraints = []) {
  if (value === null || typeof value !== 'object') {
    return constraints;
  }
  if (value.type === 'integer') {
    constraints.push({ location, schema: value });
  }
  for (const [key, child] of Object.entries(value)) {
    collectIntegerConstraints(child, `${location}/${key}`, constraints);
  }
  return constraints;
}

test('publishes the seven canonical v1 JSON Schemas', async () => {
  assert.ok(existsSync(schemaRoot), 'v1 contract schema directory must exist');
  const files = await readdir(schemaRoot);
  for (const type of canonicalTypes) {
    assert.ok(files.includes(`${type}.schema.json`), `missing schema for ${type}`);
  }

  for (const type of canonicalTypes) {
    const schema = await readJson(path.join(schemaRoot, `${type}.schema.json`));
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.additionalProperties, false);
  }
});

test('valid examples validate and TypeScript round-trip without data loss', async () => {
  const [{ default: Ajv2020 }, { default: addFormats }, roundTripModule] = await Promise.all([
    import('ajv/dist/2020.js'),
    import('ajv-formats'),
    import(pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href),
  ]);
  const { roundTrip } = roundTripModule;
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);

  for (const file of await readdir(schemaRoot)) {
    if (file.endsWith('.schema.json')) {
      ajv.addSchema(await readJson(path.join(schemaRoot, file)));
    }
  }

  for (const type of canonicalTypes) {
    const value = await readJson(path.join(examplesRoot, 'valid', `${type}.json`));
    const validate = ajv.getSchema(`https://mc-agent.local/schemas/v1/${type}.schema.json`);
    assert.ok(validate, `schema ${type} was not registered`);
    assert.equal(validate(value), true, JSON.stringify(validate.errors));
    assert.deepEqual(canonicalJson(roundTrip[type](JSON.stringify(value))), canonicalJson(value));
  }
});

test('invalid examples are rejected for the documented reason', async () => {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import('ajv/dist/2020.js'),
    import('ajv-formats'),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  for (const file of await readdir(schemaRoot)) {
    if (file.endsWith('.schema.json')) {
      ajv.addSchema(await readJson(path.join(schemaRoot, file)));
    }
  }

  const manifest = await readJson(path.join(examplesRoot, 'invalid', 'manifest.json'));
  for (const entry of manifest.schema_examples) {
    const value = await readJson(path.join(examplesRoot, 'invalid', entry.file));
    const validate = ajv.getSchema(
      `https://mc-agent.local/schemas/v1/${entry.schema}.schema.json`,
    );
    assert.equal(validate(value), false, `${entry.file} unexpectedly validated`);
  }
  for (const entry of manifest.query_examples) {
    const query = await readJson(path.join(examplesRoot, 'invalid', entry.file));
    const openapi = await readJson(path.join(contractsRoot, 'openapi', entry.openapi));
    const parameter = openapi.paths[entry.path][entry.method].parameters.find(
      (candidate) => candidate.name === entry.parameter,
    );
    assert.ok(parameter, `${entry.parameter} parameter is not documented`);
    const validate = ajv.compile(parameter.schema);
    assert.equal(
      validate(query[entry.parameter]),
      false,
      `${entry.file} unexpectedly validated against the OpenAPI parameter`,
    );
  }
});

test('task progress is an integer percentage from zero through one hundred', async () => {
  const [{ default: Ajv2020 }, { default: addFormats }, taskSchema] = await Promise.all([
    import('ajv/dist/2020.js'),
    import('ajv-formats'),
    readJson(path.join(schemaRoot, 'task.schema.json')),
  ]);
  assert.deepEqual(taskSchema.properties.progress, {
    type: 'integer',
    minimum: 0,
    maximum: 100,
  });
  const ajv = new Ajv2020({ strict: true });
  addFormats(ajv);
  const common = await readJson(path.join(schemaRoot, 'common.schema.json'));
  ajv.addSchema(common);
  const validate = ajv.compile(taskSchema);
  const taskValue = await readJson(path.join(examplesRoot, 'valid', 'task.json'));
  taskValue.progress = 1;
  assert.equal(validate(taskValue), true);
  taskValue.progress = 101;
  assert.equal(validate(taskValue), false);
});

test('every canonical integer is bounded by TypeScript safe precision', async () => {
  for (const file of await readdir(schemaRoot)) {
    if (!file.endsWith('.schema.json')) {
      continue;
    }
    const schema = await readJson(path.join(schemaRoot, file));
    for (const constraint of collectIntegerConstraints(schema)) {
      assert.equal(
        Number.isInteger(constraint.schema.maximum),
        true,
        `${file}${constraint.location} must declare an integer maximum`,
      );
      assert.ok(
        constraint.schema.maximum <= maxSafeInteger,
        `${file}${constraint.location} exceeds Number.MAX_SAFE_INTEGER`,
      );
    }
  }
});

test('TypeScript preserves MAX_SAFE_INTEGER and rejects the next integer', async () => {
  const { roundTrip } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  const command = await readJson(
    path.join(examplesRoot, 'valid', 'command-envelope.json'),
  );
  command.timeout_ms = maxSafeInteger;
  const serialized = JSON.stringify(command);
  const normalized = roundTrip['command-envelope'](serialized);
  assert.equal(normalized.timeout_ms, maxSafeInteger);
  assert.match(
    JSON.stringify(normalized),
    /"timeout_ms":9007199254740991/,
  );

  const unsafe = serialized.replace(
    '"timeout_ms":9007199254740991',
    '"timeout_ms":9007199254740992',
  );
  assert.throws(
    () => roundTrip['command-envelope'](unsafe),
    /timeout_ms/,
  );
});

test('TypeScript rejects invalid RFC3339 calendar dates', async () => {
  const { roundTrip } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  const taskValue = await readJson(path.join(examplesRoot, 'valid', 'task.json'));
  for (const invalidDate of [
    '2026-13-01T08:00:00Z',
    '2026-02-30T08:00:00Z',
  ]) {
    taskValue.createdAt = invalidDate;
    assert.throws(() => roundTrip.task(JSON.stringify(taskValue)), /createdAt/);
  }
});

test('TypeScript rejects non-JSON numeric constants', async () => {
  const { roundTrip } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  const taskValue = await readJson(path.join(examplesRoot, 'valid', 'task.json'));
  taskValue.normalizedGoal = { invalid: '__NON_JSON__' };
  for (const constant of ['NaN', 'Infinity']) {
    const serialized = JSON.stringify(taskValue).replace(
      '"__NON_JSON__"',
      constant,
    );
    assert.throws(() => roundTrip.task(serialized), SyntaxError);
  }
});

test('generated TypeScript converters enforce runtime contract validation', async () => {
  const taskModule = await import(
    pathToFileURL(
      path.join(
        contractsRoot,
        'dist',
        'generated',
        'typescript',
        'task.js',
      ),
    ).href
  );
  assert.equal(typeof taskModule.Convert, 'function');
  const taskValue = await readJson(path.join(examplesRoot, 'valid', 'task.json'));
  const decoded = taskModule.Convert.toTask(JSON.stringify(taskValue));
  assert.deepEqual(
    canonicalJson(JSON.parse(taskModule.Convert.taskToJson(decoded))),
    canonicalJson(taskValue),
  );

  const { roundTrip } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  taskValue.unexpected = true;
  assert.throws(() => roundTrip.task(JSON.stringify(taskValue)), /Invalid value/);
});

test('contracts package declares stable runtime and type exports', async () => {
  const packageJson = await readJson(path.join(contractsRoot, 'package.json'));
  assert.equal(packageJson.main, './dist/src/index.js');
  assert.equal(packageJson.types, './dist/src/index.d.ts');
  assert.deepEqual(packageJson.exports, {
    '.': {
      types: './dist/src/index.d.ts',
      import: './dist/src/index.js',
    },
  });
});

test('contracts package supports a bare runtime import', async () => {
  const publicApi = await import('@mc-agent/contracts');
  assert.equal(typeof publicApi.roundTrip.task, 'function');
  assert.equal(typeof publicApi.parseCommandEnvelope, 'function');
});

test('contracts package types compile for a bare-name consumer', () => {
  const typescriptBin = path.resolve(
    contractsRoot,
    '..',
    '..',
    'node_modules',
    'typescript',
    'bin',
    'tsc',
  );
  const consumer = spawnSync(
    process.execPath,
    [
      typescriptBin,
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      path.join(contractsRoot, 'test', 'consumer.ts'),
    ],
    { encoding: 'utf8' },
  );
  assert.equal(consumer.status, 0, consumer.stderr || consumer.stdout);
});

test('TypeScript runtime validates canonical constraints before generated conversion', async () => {
  const { roundTrip } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  const command = await readJson(
    path.join(examplesRoot, 'valid', 'command-envelope.json'),
  );
  command.command_id = '550e8400-e29b-41d4-a716-446655440000';
  assert.throws(
    () => roundTrip['command-envelope'](JSON.stringify(command)),
    /command_id/,
  );

  const taskValue = await readJson(path.join(examplesRoot, 'valid', 'task.json'));
  taskValue.progress = 50.5;
  assert.throws(() => roundTrip.task(JSON.stringify(taskValue)), /progress/);
});

test('command expiry is later than issue time in the TypeScript runtime', async () => {
  const { parseCommandEnvelope } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  const command = await readJson(
    path.join(examplesRoot, 'valid', 'command-envelope.json'),
  );
  command.expires_at = command.issued_at;
  assert.throws(
    () => parseCommandEnvelope(JSON.stringify(command)),
    /expires_at must be later than issued_at/,
  );
  command.expires_at = '2026-07-12T07:59:59Z';
  assert.throws(
    () => parseCommandEnvelope(JSON.stringify(command)),
    /expires_at must be later than issued_at/,
  );
});

test('TypeScript runtime preserves arbitrary fractional-second ordering', async () => {
  const { parseCommandEnvelope } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  const command = await readJson(
    path.join(examplesRoot, 'valid', 'command-envelope.json'),
  );
  for (const [issuedAt, expiresAt] of [
    ['2026-07-12T08:00:00.0001Z', '2026-07-12T08:00:00.0002Z'],
    ['2026-07-12T08:00:00.0000001Z', '2026-07-12T08:00:00.0000002Z'],
  ]) {
    command.issued_at = issuedAt;
    command.expires_at = expiresAt;
    assert.doesNotThrow(() => parseCommandEnvelope(JSON.stringify(command)));
  }
  command.issued_at = '2026-07-12T08:00:00.0002Z';
  command.expires_at = '2026-07-12T08:00:00.0002Z';
  assert.throws(
    () => parseCommandEnvelope(JSON.stringify(command)),
    /expires_at must be later than issued_at/,
  );
  command.expires_at = '2026-07-12T08:00:00.0001Z';
  assert.throws(
    () => parseCommandEnvelope(JSON.stringify(command)),
    /expires_at must be later than issued_at/,
  );
});

test('TypeScript and Python normalize the same canonical JSON', async () => {
  const { roundTrip } = await import(
    pathToFileURL(path.join(contractsRoot, 'dist', 'src', 'roundtrip.js')).href
  );
  const typescriptNormalized = {};
  for (const type of canonicalTypes) {
    const value = await readJson(path.join(examplesRoot, 'valid', `${type}.json`));
    typescriptNormalized[type] = canonicalJson(roundTrip[type](JSON.stringify(value)));
  }

  const python = spawnSync(
    'python',
    [path.join(contractsRoot, 'test', 'normalize_examples.py')],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PYTHONDONTWRITEBYTECODE: '1',
      },
    },
  );
  assert.equal(python.status, 0, python.stderr);
  assert.deepEqual(JSON.parse(python.stdout), typescriptNormalized);
});

test('OpenAPI documents resolve external schemas and cover protocol surfaces', async () => {
  const { default: $RefParser } = await import(
    '@apidevtools/json-schema-ref-parser'
  );
  const bundledDocuments = await Promise.all([
    $RefParser.bundle(path.join(contractsRoot, 'openapi', 'gateway.openapi.json')),
    $RefParser.bundle(path.join(contractsRoot, 'openapi', 'agent-core.openapi.json')),
  ]);
  const documents = await Promise.all([
    readJson(path.join(contractsRoot, 'openapi', 'gateway.openapi.json')),
    readJson(path.join(contractsRoot, 'openapi', 'agent-core.openapi.json')),
  ]);
  const expectedPaths = [
    '/healthz',
    '/readyz',
    '/internal/v1/commands',
    '/internal/v1/commands/{command_id}/cancel',
    '/internal/v1/agents/{agent_id}/snapshot',
    '/internal/v1/events',
    '/api/v1/agents',
    '/api/v1/agents/{agent_id}',
    '/api/v1/tasks',
    '/api/v1/tasks/{task_id}',
    '/api/v1/tasks/{task_id}/events',
    '/api/v1/executions',
    '/api/v1/system/health',
    '/api/v1/stream',
  ];
  const paths = new Set(documents.flatMap((document) => Object.keys(document.paths)));
  assert.deepEqual([...paths].sort(), expectedPaths.sort());

  const operationIds = documents.flatMap((document) =>
    Object.values(document.paths).flatMap((item) =>
      Object.values(item)
        .filter((operation) => operation && typeof operation === 'object')
        .map((operation) => operation.operationId)
        .filter(Boolean),
    ),
  );
  assert.equal(new Set(operationIds).size, operationIds.length);

  const gateway = documents[0];
  assert.equal(
    gateway.paths['/internal/v1/events'].get.responses['101'].content,
    undefined,
  );
  const core = documents[1];
  const bundledCore = bundledDocuments[1];
  assert.ok(
    core.paths['/api/v1/stream'].get.responses['200'].content['text/event-stream'],
  );
  const taskDetailSchema =
    core.paths['/api/v1/tasks/{task_id}'].get.responses['200'].content[
      'application/json'
    ].schema;
  assert.equal(taskDetailSchema.type, 'object');
  assert.equal(taskDetailSchema.additionalProperties, false);
  assert.deepEqual(taskDetailSchema.required, ['task', 'steps']);
  assert.equal(taskDetailSchema.properties.task.$ref, '../schemas/v1/task.schema.json');
  assert.equal(taskDetailSchema.properties.steps.type, 'array');
  assert.equal(
    taskDetailSchema.properties.steps.items.$ref,
    '../schemas/v1/task-step.schema.json',
  );
  const bundledTaskDetail =
    bundledCore.paths['/api/v1/tasks/{task_id}'].get.responses['200'].content[
      'application/json'
    ].schema;
  assert.equal(bundledTaskDetail.properties.steps.type, 'array');
  assert.equal(bundledTaskDetail.properties.steps.items.title, 'TaskStep');

  const taskStatusParameter = core.paths['/api/v1/tasks'].get.parameters.find(
    (parameter) => parameter.name === 'status',
  );
  const executionStatusParameter = core.paths['/api/v1/executions'].get.parameters.find(
    (parameter) => parameter.name === 'status',
  );
  assert.equal(
    taskStatusParameter.schema.$ref,
    '../schemas/v1/task.schema.json#/$defs/TaskStatus',
  );
  assert.equal(
    executionStatusParameter.schema.$ref,
    '../schemas/v1/tool-execution.schema.json#/$defs/ToolExecutionStatus',
  );
  for (const pathItem of Object.values(core.paths)) {
    for (const operation of Object.values(pathItem)) {
      if (operation?.parameters) {
        for (const parameter of operation.parameters) {
          if (parameter.name === 'limit') {
            assert.equal(parameter.schema.default, 50);
            assert.equal(parameter.schema.maximum, 200);
          }
        }
      }
    }
  }

  const taskSchema = await readJson(path.join(schemaRoot, 'task.schema.json'));
  const executionSchema = await readJson(
    path.join(schemaRoot, 'tool-execution.schema.json'),
  );
  assert.equal(taskSchema.properties.status.$ref, '#/$defs/TaskStatus');
  assert.deepEqual(taskSchema.$defs.TaskStatus.enum, [
    'RECEIVED',
    'PLANNING',
    'RUNNING',
    'SUCCEEDED',
    'FAILED',
    'CANCELLED',
  ]);
  assert.equal(
    executionSchema.properties.status.$ref,
    '#/$defs/ToolExecutionStatus',
  );

  const serialized = JSON.stringify(documents);
  for (const type of canonicalTypes) {
    if (serialized.includes(`${type}.schema.json`)) {
      await readJson(path.join(schemaRoot, `${type}.schema.json`));
    }
  }
});
