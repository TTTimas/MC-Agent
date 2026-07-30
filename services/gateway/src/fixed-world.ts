import { createHash } from 'node:crypto';

export type BlockPosition = {
  x: number;
  y: number;
  z: number;
};

export type FixedWorldProbe = {
  role: string;
  position: BlockPosition;
  expected_block: string;
};

export type FixedWorldManifest = {
  schema_version: 1;
  scenario_id: 'm0-fixed-world';
  scenario_version: string;
  minecraft: {
    version: '1.21.4';
    paper_build: 227;
    world_name: 'world';
    seed: 8675309;
    dimension: 'minecraft:overworld';
  };
  allowlisted_players: Array<{
    name: string;
    offline_uuid: string;
    role: 'agent' | 'tester';
  }>;
  platform: {
    min: BlockPosition;
    max: BlockPosition;
    block: string;
  };
  spawn: BlockPosition;
  path_target: BlockPosition & { tolerance: number };
  log_probe: {
    position: BlockPosition;
    block: string;
    tag: 'minecraft:logs';
  };
  tag_marker: {
    position: BlockPosition;
    block: string;
  };
  semantic_state: {
    algorithm: 'sha256';
    expected_hash: string;
    probes: FixedWorldProbe[];
  };
};

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type SemanticWorldState = {
  schema_version: 1;
  scenario_id: string;
  scenario_version: string;
  minecraft: FixedWorldManifest['minecraft'];
  spawn: BlockPosition;
  path_target: BlockPosition;
  probes: Array<{
    role: string;
    position: BlockPosition;
    block: string;
  }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
}

function assertPosition(value: unknown, label: string): asserts value is BlockPosition {
  assertRecord(value, label);
  for (const coordinate of ['x', 'y', 'z'] as const) {
    if (typeof value[coordinate] !== 'number' || !Number.isFinite(value[coordinate])) {
      throw new Error(`${label}.${coordinate} must be a finite number`);
    }
  }
}

function assertNamespacedIdentifier(value: unknown, label: string): asserts value is string {
  if (
    typeof value !== 'string'
    || !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value)
  ) {
    throw new Error(`${label} must be a namespaced identifier`);
  }
}

function normalizeJson(value: unknown): JsonValue {
  if (Array.isArray(value)) return value.map(normalizeJson);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalizeJson((value as Record<string, unknown>)[key])]),
    );
  }
  if (
    value === null
    || typeof value === 'boolean'
    || typeof value === 'string'
    || (typeof value === 'number' && Number.isFinite(value))
  ) {
    return value;
  }
  throw new Error(`value is not canonical JSON: ${String(value)}`);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeJson(value));
}

export function parseFixedWorldManifest(value: unknown): FixedWorldManifest {
  assertRecord(value, 'fixed-world manifest');
  assertRecord(value.minecraft, 'minecraft');
  assertRecord(value.semantic_state, 'semantic_state');

  if (value.schema_version !== 1) throw new Error('schema_version must be 1');
  if (value.scenario_id !== 'm0-fixed-world') throw new Error('scenario_id must be m0-fixed-world');
  if (typeof value.scenario_version !== 'string' || value.scenario_version.length === 0) {
    throw new Error('scenario_version must be a non-empty string');
  }
  if (value.minecraft.version !== '1.21.4') throw new Error('Minecraft version must be 1.21.4');
  if (value.minecraft.paper_build !== 227) throw new Error('Paper build must be 227');
  if (value.minecraft.world_name !== 'world') throw new Error('world_name must be world');
  if (value.minecraft.seed !== 8675309) throw new Error('seed must be 8675309');
  if (value.minecraft.dimension !== 'minecraft:overworld') {
    throw new Error('dimension must be minecraft:overworld');
  }

  if (!Array.isArray(value.allowlisted_players) || value.allowlisted_players.length !== 2) {
    throw new Error('allowlisted_players must contain exactly 2 players');
  }
  for (const [index, player] of value.allowlisted_players.entries()) {
    const label = `allowlisted_players[${index}]`;
    assertRecord(player, label);
    if (typeof player.name !== 'string' || !/^[A-Za-z0-9_]{3,16}$/.test(player.name)) {
      throw new Error(`${label}.name must be a valid Minecraft name`);
    }
    if (
      typeof player.offline_uuid !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        player.offline_uuid,
      )
    ) {
      throw new Error(`${label}.offline_uuid must be a lowercase RFC 4122 UUID`);
    }
    if (player.role !== 'agent' && player.role !== 'tester') {
      throw new Error(`${label}.role must be agent or tester`);
    }
  }

  const players = value.allowlisted_players as Array<Record<string, unknown>>;
  if (new Set(players.map(({ role }) => role)).size !== players.length) {
    throw new Error('player roles must be unique');
  }
  if (new Set(players.map(({ name }) => name)).size !== players.length) {
    throw new Error('player names must be unique');
  }
  if (new Set(players.map(({ offline_uuid: uuid }) => uuid)).size !== players.length) {
    throw new Error('player UUIDs must be unique');
  }
  const canonicalPlayers = {
    agent: {
      name: 'MC_Agent',
      offline_uuid: '3a434773-d100-3b2c-8293-36bbd6d86b2f',
    },
    tester: {
      name: 'MC_Tester',
      offline_uuid: 'e2990175-33e5-38c1-ac87-6c8c127fbcd5',
    },
  } as const;
  for (const player of players) {
    const expected = canonicalPlayers[player.role as keyof typeof canonicalPlayers];
    if (player.name !== expected.name || player.offline_uuid !== expected.offline_uuid) {
      throw new Error(`${player.role as string} identity must match the canonical fixed-world player`);
    }
  }

  assertRecord(value.platform, 'platform');
  assertPosition(value.platform.min, 'platform.min');
  assertPosition(value.platform.max, 'platform.max');
  assertNamespacedIdentifier(value.platform.block, 'platform.block');
  assertPosition(value.spawn, 'spawn');
  assertRecord(value.path_target, 'path_target');
  const pathTolerance = value.path_target.tolerance;
  assertPosition(value.path_target, 'path_target');
  if (
    typeof pathTolerance !== 'number'
    || !Number.isFinite(pathTolerance)
    || pathTolerance < 0
  ) {
    throw new Error('path_target.tolerance must be a non-negative finite number');
  }

  assertRecord(value.log_probe, 'log_probe');
  assertPosition(value.log_probe.position, 'log_probe.position');
  assertNamespacedIdentifier(value.log_probe.block, 'log_probe.block');
  assertNamespacedIdentifier(value.log_probe.tag, 'log_probe.tag');
  if (value.log_probe.tag !== 'minecraft:logs') {
    throw new Error('log_probe.tag must be minecraft:logs');
  }

  assertRecord(value.tag_marker, 'tag_marker');
  assertPosition(value.tag_marker.position, 'tag_marker.position');
  assertNamespacedIdentifier(value.tag_marker.block, 'tag_marker.block');

  if (value.semantic_state.algorithm !== 'sha256') {
    throw new Error('semantic_state algorithm must be sha256');
  }
  if (
    typeof value.semantic_state.expected_hash !== 'string'
    || !/^[a-f0-9]{64}$/.test(value.semantic_state.expected_hash)
  ) {
    throw new Error('semantic_state expected_hash must be a lowercase SHA-256');
  }
  if (!Array.isArray(value.semantic_state.probes) || value.semantic_state.probes.length === 0) {
    throw new Error('semantic_state probes must be a non-empty array');
  }
  const probeRoles = new Set<string>();
  for (const [index, probe] of value.semantic_state.probes.entries()) {
    const label = `semantic_state.probes[${index}]`;
    assertRecord(probe, label);
    if (typeof probe.role !== 'string' || !/^[a-z][a-z0-9_]*$/.test(probe.role)) {
      throw new Error(`${label}.role must be a stable snake_case identifier`);
    }
    if (probeRoles.has(probe.role)) throw new Error('probe roles must be unique');
    probeRoles.add(probe.role);
    assertPosition(probe.position, `${label}.position`);
    assertNamespacedIdentifier(probe.expected_block, `${label}.expected_block`);
  }

  return value as FixedWorldManifest;
}

export function buildSemanticWorldState(
  manifest: FixedWorldManifest,
  observations: Readonly<Record<string, string>>,
): SemanticWorldState {
  const probes = manifest.semantic_state.probes.map(({ role, position }) => {
    const block = observations[role];
    if (typeof block !== 'string') throw new Error(`missing observation for ${role}`);
    return { role, position, block };
  });

  return {
    schema_version: manifest.schema_version,
    scenario_id: manifest.scenario_id,
    scenario_version: manifest.scenario_version,
    minecraft: manifest.minecraft,
    spawn: manifest.spawn,
    path_target: {
      x: manifest.path_target.x,
      y: manifest.path_target.y,
      z: manifest.path_target.z,
    },
    probes,
  };
}

export function hashSemanticWorldState(state: SemanticWorldState): string {
  return createHash('sha256').update(canonicalJson(state)).digest('hex');
}

export function isBlockGoalReached(
  position: BlockPosition,
  target: BlockPosition,
  range: number,
): boolean {
  if (!Number.isFinite(range) || range < 0) throw new Error('goal range must be non-negative');

  const deltaX = Math.floor(position.x) - Math.floor(target.x);
  const deltaY = Math.floor(position.y) - Math.floor(target.y);
  const deltaZ = Math.floor(position.z) - Math.floor(target.z);
  return deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ <= range * range;
}

export async function runWithBotLifecycle<TBot>(
  create: () => TBot,
  execute: (bot: TBot) => Promise<void>,
  cleanup: {
    stop: (bot: TBot) => void;
    quit: (bot: TBot) => void;
  },
): Promise<void> {
  const bot = create();
  const errors: unknown[] = [];

  try {
    await execute(bot);
  } catch (error) {
    errors.push(error);
  }

  try {
    cleanup.stop(bot);
  } catch (error) {
    errors.push(error);
  }
  try {
    cleanup.quit(bot);
  } catch (error) {
    errors.push(error);
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, 'fixed-world smoke execution and cleanup failed');
  }
}

export async function runPathfinderGoal(
  navigate: () => Promise<void>,
  stop: () => void,
  options: { phase: string; timeoutMs: number },
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutError = new Error(`${options.phase} timed out after ${options.timeoutMs}ms`);
      try {
        stop();
        reject(timeoutError);
      } catch (stopError) {
        reject(new AggregateError(
          [timeoutError, stopError],
          `${options.phase} timed out and pathfinder cleanup failed`,
        ));
      }
    }, options.timeoutMs);
  });

  try {
    await Promise.race([Promise.resolve().then(navigate), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
