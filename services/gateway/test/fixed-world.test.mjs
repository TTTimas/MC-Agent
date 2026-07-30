import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildSemanticWorldState,
  canonicalJson,
  hashSemanticWorldState,
  isBlockGoalReached,
  parseFixedWorldManifest,
  runWithBotLifecycle,
  runPathfinderGoal,
} from '../dist/fixed-world.js';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const manifest = {
  schema_version: 1,
  scenario_id: 'm0-fixed-world',
  scenario_version: '1.0.0',
  minecraft: {
    version: '1.21.4',
    paper_build: 227,
    world_name: 'world',
    seed: 8675309,
    dimension: 'minecraft:overworld',
  },
  allowlisted_players: [
    { name: 'MC_Agent', offline_uuid: '3a434773-d100-3b2c-8293-36bbd6d86b2f', role: 'agent' },
    { name: 'MC_Tester', offline_uuid: 'e2990175-33e5-38c1-ac87-6c8c127fbcd5', role: 'tester' },
  ],
  platform: {
    min: { x: 0, y: 80, z: 0 },
    max: { x: 12, y: 80, z: 5 },
    block: 'minecraft:stone',
  },
  spawn: { x: 1.5, y: 81, z: 2.5 },
  path_target: { x: 5, y: 81, z: 2, tolerance: 1 },
  log_probe: {
    position: { x: 8, y: 81, z: 2 },
    block: 'minecraft:oak_log',
    tag: 'minecraft:logs',
  },
  tag_marker: {
    position: { x: 8, y: 82, z: 2 },
    block: 'minecraft:emerald_block',
  },
  semantic_state: {
    algorithm: 'sha256',
    expected_hash: '0'.repeat(64),
    probes: [
      { role: 'platform_min', position: { x: 0, y: 80, z: 0 }, expected_block: 'minecraft:stone' },
      { role: 'spawn_support', position: { x: 1, y: 80, z: 2 }, expected_block: 'minecraft:stone' },
      { role: 'path_support', position: { x: 5, y: 80, z: 2 }, expected_block: 'minecraft:stone' },
      { role: 'platform_max', position: { x: 12, y: 80, z: 5 }, expected_block: 'minecraft:stone' },
      { role: 'log_probe', position: { x: 8, y: 81, z: 2 }, expected_block: 'minecraft:oak_log' },
      { role: 'tag_marker', position: { x: 8, y: 82, z: 2 }, expected_block: 'minecraft:emerald_block' },
    ],
  },
};

test('canonical JSON recursively sorts object keys without reordering arrays', () => {
  assert.equal(
    canonicalJson({ z: 1, a: { y: 2, b: 3 }, list: [{ q: 4, a: 5 }, 6] }),
    '{"a":{"b":3,"y":2},"list":[{"a":5,"q":4},6],"z":1}',
  );
});

test('semantic world hash is deterministic across observation insertion order', () => {
  const parsed = parseFixedWorldManifest(manifest);
  const observations = Object.fromEntries(
    parsed.semantic_state.probes.map(({ role, expected_block }) => [role, expected_block]),
  );
  const reversed = Object.fromEntries(Object.entries(observations).reverse());

  const state = buildSemanticWorldState(parsed, observations);
  const reversedState = buildSemanticWorldState(parsed, reversed);

  assert.deepEqual(reversedState, state);
  assert.equal(hashSemanticWorldState(reversedState), hashSemanticWorldState(state));
  assert.match(hashSemanticWorldState(state), /^[a-f0-9]{64}$/);
});

test('semantic world hash changes when the observed log is mutated', () => {
  const parsed = parseFixedWorldManifest(manifest);
  const observations = Object.fromEntries(
    parsed.semantic_state.probes.map(({ role, expected_block }) => [role, expected_block]),
  );
  const baseline = buildSemanticWorldState(parsed, observations);
  const mutated = buildSemanticWorldState(parsed, { ...observations, log_probe: 'minecraft:air' });

  assert.notEqual(hashSemanticWorldState(mutated), hashSemanticWorldState(baseline));
});

test('manifest parser rejects a seed drift', () => {
  assert.throws(
    () => parseFixedWorldManifest({
      ...manifest,
      minecraft: { ...manifest.minecraft, seed: 123 },
    }),
    /seed must be 8675309/,
  );
});

const malformedManifestCases = [
  {
    name: 'allowlist cardinality',
    mutate: (value) => {
      value.allowlisted_players.pop();
    },
    expected: /allowlisted_players must contain exactly 2 players/,
  },
  {
    name: 'allowlist object shape',
    mutate: (value) => {
      value.allowlisted_players[0] = null;
    },
    expected: /allowlisted_players\[0\] must be an object/,
  },
  {
    name: 'player name format',
    mutate: (value) => {
      value.allowlisted_players[0].name = 'bad player name';
    },
    expected: /allowlisted_players\[0\]\.name/,
  },
  {
    name: 'player UUID format',
    mutate: (value) => {
      value.allowlisted_players[0].offline_uuid = 'not-a-uuid';
    },
    expected: /allowlisted_players\[0\]\.offline_uuid/,
  },
  {
    name: 'player role value',
    mutate: (value) => {
      value.allowlisted_players[0].role = 'observer';
    },
    expected: /allowlisted_players\[0\]\.role must be agent or tester/,
  },
  {
    name: 'unique player roles',
    mutate: (value) => {
      value.allowlisted_players[1].role = 'agent';
    },
    expected: /player roles must be unique/,
  },
  {
    name: 'unique player names',
    mutate: (value) => {
      value.allowlisted_players[1].name = value.allowlisted_players[0].name;
    },
    expected: /player names must be unique/,
  },
  {
    name: 'unique player UUIDs',
    mutate: (value) => {
      value.allowlisted_players[1].offline_uuid = value.allowlisted_players[0].offline_uuid;
    },
    expected: /player UUIDs must be unique/,
  },
  {
    name: 'canonical player identity',
    mutate: (value) => {
      value.allowlisted_players[0].name = 'MC_Other';
    },
    expected: /agent identity must match the canonical fixed-world player/,
  },
  {
    name: 'platform object shape',
    mutate: (value) => {
      value.platform = null;
    },
    expected: /platform must be an object/,
  },
  {
    name: 'finite platform coordinate',
    mutate: (value) => {
      value.platform.min.x = Number.NaN;
    },
    expected: /platform\.min\.x must be a finite number/,
  },
  {
    name: 'finite spawn coordinate',
    mutate: (value) => {
      value.spawn.y = Number.POSITIVE_INFINITY;
    },
    expected: /spawn\.y must be a finite number/,
  },
  {
    name: 'spawn object shape',
    mutate: (value) => {
      value.spawn = null;
    },
    expected: /spawn must be an object/,
  },
  {
    name: 'path target object shape',
    mutate: (value) => {
      value.path_target = null;
    },
    expected: /path_target must be an object/,
  },
  {
    name: 'non-negative path tolerance',
    mutate: (value) => {
      value.path_target.tolerance = -1;
    },
    expected: /path_target\.tolerance must be a non-negative finite number/,
  },
  {
    name: 'namespaced platform block',
    mutate: (value) => {
      value.platform.block = 'stone';
    },
    expected: /platform\.block must be a namespaced identifier/,
  },
  {
    name: 'log probe position shape',
    mutate: (value) => {
      value.log_probe.position = null;
    },
    expected: /log_probe\.position must be an object/,
  },
  {
    name: 'log probe object shape',
    mutate: (value) => {
      value.log_probe = null;
    },
    expected: /log_probe must be an object/,
  },
  {
    name: 'namespaced log block',
    mutate: (value) => {
      value.log_probe.block = 'oak_log';
    },
    expected: /log_probe\.block must be a namespaced identifier/,
  },
  {
    name: 'namespaced log tag',
    mutate: (value) => {
      value.log_probe.tag = 'logs';
    },
    expected: /log_probe\.tag must be a namespaced identifier/,
  },
  {
    name: 'namespaced marker block',
    mutate: (value) => {
      value.tag_marker.block = 'emerald_block';
    },
    expected: /tag_marker\.block must be a namespaced identifier/,
  },
  {
    name: 'tag marker object shape',
    mutate: (value) => {
      value.tag_marker = null;
    },
    expected: /tag_marker must be an object/,
  },
  {
    name: 'non-empty probe array',
    mutate: (value) => {
      value.semantic_state.probes = [];
    },
    expected: /semantic_state probes must be a non-empty array/,
  },
  {
    name: 'probe object shape',
    mutate: (value) => {
      value.semantic_state.probes[0] = null;
    },
    expected: /semantic_state\.probes\[0\] must be an object/,
  },
  {
    name: 'unique probe role',
    mutate: (value) => {
      value.semantic_state.probes[1].role = value.semantic_state.probes[0].role;
    },
    expected: /probe roles must be unique/,
  },
  {
    name: 'probe role format',
    mutate: (value) => {
      value.semantic_state.probes[0].role = 'Bad Role';
    },
    expected: /semantic_state\.probes\[0\]\.role must be a stable snake_case identifier/,
  },
  {
    name: 'finite probe position',
    mutate: (value) => {
      value.semantic_state.probes[0].position.z = Number.NaN;
    },
    expected: /semantic_state\.probes\[0\]\.position\.z must be a finite number/,
  },
  {
    name: 'namespaced expected block',
    mutate: (value) => {
      value.semantic_state.probes[0].expected_block = 'stone';
    },
    expected: /semantic_state\.probes\[0\]\.expected_block must be a namespaced identifier/,
  },
];

for (const malformed of malformedManifestCases) {
  test(`manifest parser rejects malformed ${malformed.name}`, () => {
    const candidate = structuredClone(manifest);
    malformed.mutate(candidate);
    assert.throws(() => parseFixedWorldManifest(candidate), malformed.expected);
  });
}

test('semantic state construction rejects missing observations', () => {
  const parsed = parseFixedWorldManifest(manifest);
  assert.throws(
    () => buildSemanticWorldState(parsed, {}),
    /missing observation for platform_min/,
  );
});

test('tracked manifest expected hash matches its canonical semantic baseline', async () => {
  const trackedManifest = parseFixedWorldManifest(JSON.parse(await readFile(
    path.join(repositoryRoot, 'infra/paper/fixed-world/scenario.v1.json'),
    'utf8',
  )));
  const observations = Object.fromEntries(
    trackedManifest.semantic_state.probes.map(({ role, expected_block }) => [role, expected_block]),
  );

  assert.equal(
    hashSemanticWorldState(buildSemanticWorldState(trackedManifest, observations)),
    trackedManifest.semantic_state.expected_hash,
  );
});

test('pathfinder goal timeout stops a navigation that never settles', async () => {
  let stopCalls = 0;
  const neverSettles = new Promise(() => {});

  await assert.rejects(
    runPathfinderGoal(
      () => neverSettles,
      () => {
        stopCalls += 1;
      },
      { phase: 'path_target', timeoutMs: 20 },
    ),
    /path_target timed out after 20ms/,
  );
  assert.equal(stopCalls, 1);
});

test('completed pathfinder goal clears its timeout without stopping navigation', async () => {
  let stopCalls = 0;

  await runPathfinderGoal(
    async () => {},
    () => {
      stopCalls += 1;
    },
    { phase: 'path_target', timeoutMs: 100 },
  );

  assert.equal(stopCalls, 0);
});

test('block goal verification floors the bot node and enforces the goal radius', () => {
  const target = { x: 5, y: 81, z: 2 };

  assert.equal(
    isBlockGoalReached({ x: 5.8, y: 81, z: 2.2 }, target, 1),
    true,
  );
  assert.equal(
    isBlockGoalReached({ x: 10.5, y: 64, z: -7.5 }, target, 1),
    false,
  );
});

test('bot lifecycle cleans up when plugin loading throws', async () => {
  const primaryError = new Error('plugin load failed');
  const calls = [];
  const bot = {
    loadPlugin() {
      calls.push('load-plugin');
      throw primaryError;
    },
    pathfinder: {
      stop() {
        calls.push('stop');
      },
    },
    quit() {
      calls.push('quit');
    },
  };

  await assert.rejects(
    runWithBotLifecycle(
      () => {
        calls.push('create');
        return bot;
      },
      async (createdBot) => {
        createdBot.loadPlugin();
      },
      {
        stop: (createdBot) => createdBot.pathfinder.stop(),
        quit: (createdBot) => createdBot.quit(),
      },
    ),
    (error) => error === primaryError,
  );
  assert.deepEqual(calls, ['create', 'load-plugin', 'stop', 'quit']);
});

test('bot lifecycle aggregates primary, stop, and quit errors without masking any', async () => {
  const primaryError = new Error('primary failed');
  const stopError = new Error('stop failed');
  const quitError = new Error('quit failed');

  await assert.rejects(
    runWithBotLifecycle(
      () => ({}),
      async () => {
        throw primaryError;
      },
      {
        stop: () => {
          throw stopError;
        },
        quit: () => {
          throw quitError;
        },
      },
    ),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [primaryError, stopError, quitError]);
      return true;
    },
  );
});
