import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifestPath = path.join(repositoryRoot, 'infra/paper/fixed-world/scenario.v1.json');
const datapackRoot = 'infra/paper/fixed-world/datapacks/mc_agent_fixed';

async function readRepositoryFile(relativePath) {
  return readFile(path.join(repositoryRoot, relativePath), 'utf8');
}

async function readManifest() {
  await assert.doesNotReject(
    access(manifestPath),
    'canonical fixed-world scenario manifest must exist',
  );
  return JSON.parse(await readFile(manifestPath, 'utf8'));
}

test('fixed-world manifest is the canonical versioned scenario source', async () => {
  const [manifest, properties, whitelist] = await Promise.all([
    readManifest(),
    readRepositoryFile('infra/paper/server.properties'),
    readRepositoryFile('infra/paper/whitelist.json').then(JSON.parse),
  ]);

  assert.equal(manifest.schema_version, 1);
  assert.equal(manifest.scenario_id, 'm0-fixed-world');
  assert.equal(manifest.scenario_version, '1.0.0');
  assert.equal(manifest.minecraft.version, '1.21.4');
  assert.equal(manifest.minecraft.paper_build, 227);
  assert.equal(manifest.minecraft.world_name, 'world');
  assert.equal(manifest.minecraft.seed, 8675309);
  assert.equal(manifest.minecraft.dimension, 'minecraft:overworld');
  assert.match(properties, /^level-seed=8675309$/m);
  assert.match(properties, /^max-players=6$/m);
  assert.match(properties, /^spawn-radius=0$/m);

  assert.deepEqual(
    manifest.allowlisted_players,
    [
      { name: 'MC_Agent', offline_uuid: '3a434773-d100-3b2c-8293-36bbd6d86b2f', role: 'agent' },
      { name: 'MC_Tester', offline_uuid: 'e2990175-33e5-38c1-ac87-6c8c127fbcd5', role: 'tester' },
    ],
  );
  assert.deepEqual(
    whitelist,
    manifest.allowlisted_players.map(({ name, offline_uuid: uuid }) => ({ uuid, name })),
  );
  assert.ok(whitelist.length <= 6, 'allowlist must fit max-players');

  assert.deepEqual(manifest.platform, {
    min: { x: 0, y: 80, z: 0 },
    max: { x: 12, y: 80, z: 5 },
    block: 'minecraft:stone',
  });
  assert.deepEqual(manifest.spawn, { x: 1.5, y: 81, z: 2.5 });
  assert.deepEqual(manifest.path_target, { x: 5, y: 81, z: 2, tolerance: 1 });
  assert.deepEqual(manifest.log_probe, {
    position: { x: 8, y: 81, z: 2 },
    block: 'minecraft:oak_log',
    tag: 'minecraft:logs',
  });
  assert.deepEqual(manifest.tag_marker, {
    position: { x: 8, y: 82, z: 2 },
    block: 'minecraft:emerald_block',
  });
  for (const position of [
    manifest.platform.min,
    manifest.platform.max,
    manifest.spawn,
    manifest.path_target,
    manifest.log_probe.position,
    manifest.tag_marker.position,
  ]) {
    assert.equal(Math.floor(position.x / 16), 0, 'all scenario x coordinates must stay in spawn chunk 0');
    assert.equal(Math.floor(position.z / 16), 0, 'all scenario z coordinates must stay in spawn chunk 0');
  }

  assert.equal(manifest.semantic_state.algorithm, 'sha256');
  assert.match(manifest.semantic_state.expected_hash, /^[a-f0-9]{64}$/);
  assert.ok(manifest.semantic_state.probes.length >= 6);
  assert.equal(new Set(manifest.semantic_state.probes.map(({ role }) => role)).size, manifest.semantic_state.probes.length);
});

test('Paper image carries a read-only generated datapack and initializes only after the world can tick', async () => {
  const [
    manifest,
    dockerfile,
    entrypoint,
    loadTag,
    tickTag,
    loadFunction,
    tickFunction,
    initializeFunction,
  ] = await Promise.all([
    readManifest(),
    readRepositoryFile('infra/paper/Dockerfile'),
    readRepositoryFile('infra/paper/entrypoint.sh'),
    readRepositoryFile(`${datapackRoot}/data/minecraft/tags/function/load.json`),
    readRepositoryFile(`${datapackRoot}/data/minecraft/tags/function/tick.json`),
    readRepositoryFile(`${datapackRoot}/data/mc_agent/function/load.mcfunction`),
    readRepositoryFile(`${datapackRoot}/data/mc_agent/function/tick.mcfunction`),
    readRepositoryFile(`${datapackRoot}/data/mc_agent/function/initialize.mcfunction`),
  ]);

  assert.match(dockerfile, /COPY --chown=10001:10001 infra\/paper\/fixed-world .*\/opt\/paper\/fixed-world/);
  assert.match(dockerfile, /chmod -R (?:0?444|a-w) \/opt\/paper\/fixed-world/);
  assert.match(entrypoint, /scenario\.v1\.json/);
  assert.match(entrypoint, /world\/datapacks/);
  assert.match(entrypoint, /level\.dat/);
  assert.doesNotMatch(entrypoint, /cp -[^\r\n]*f[^\r\n]*fixed-world/, 'fixture must not overwrite an existing world');
  assert.match(
    entrypoint,
    /fixture_staging="\$\{fixture_parent\}\/\.mc_agent_fixed\.staging"/,
    'new-world repair must stage on the target filesystem',
  );
  assert.match(
    entrypoint,
    /cp -R \/opt\/paper\/fixed-world\/datapacks\/mc_agent_fixed\/\. "\$\{fixture_staging\}\/"/,
  );
  assert.match(entrypoint, /chmod -R u\+rwX "\$\{fixture_staging\}"/);
  assert.match(entrypoint, /test -s "\$\{fixture_staging\}\/pack\.mcmeta"/);
  assert.match(entrypoint, /mv -- "\$\{fixture_target\}" "\$\{fixture_previous\}"/);
  assert.match(entrypoint, /mv -- "\$\{fixture_staging\}" "\$\{fixture_target\}"/);
  assert.match(
    entrypoint,
    /mv -f -- "\$\{scenario_staging\}" "\$\{scenario_target\}"/,
  );

  assert.deepEqual(JSON.parse(loadTag), { values: ['mc_agent:load'] });
  assert.deepEqual(JSON.parse(tickTag), { values: ['mc_agent:tick'] });
  assert.doesNotMatch(loadFunction, /run function mc_agent:initialize/);
  assert.match(tickFunction, /unless data storage mc_agent:fixed_world initialized/);
  assert.match(tickFunction, /run function mc_agent:initialize/);
  for (const player of manifest.allowlisted_players) {
    assert.match(
      tickFunction,
      new RegExp(
        `execute as @a\\[name=${player.name},tag=!mc_agent_fixed_spawned\\] in minecraft\\\\?:overworld run tp @s ${manifest.spawn.x} ${manifest.spawn.y} ${manifest.spawn.z}`,
      ),
      `${player.name} must be placed at the canonical spawn exactly once`,
    );
    assert.match(
      tickFunction,
      new RegExp(
        `tag @a\\[name=${player.name},tag=!mc_agent_fixed_spawned\\] add mc_agent_fixed_spawned`,
      ),
      `${player.name} must receive the fixed-spawn guard tag`,
    );
  }
  assert.match(
    initializeFunction,
    /if block 8 81 2 #minecraft:logs if block 8 82 2 minecraft:emerald_block run data modify storage mc_agent:fixed_world initialized set value 1b/,
  );

  const { min, max, block } = manifest.platform;
  assert.match(initializeFunction, new RegExp(
    `fill ${min.x} ${min.y} ${min.z} ${max.x} ${max.y} ${max.z} ${block.replace(':', '\\:')}`,
  ));
  const log = manifest.log_probe;
  const marker = manifest.tag_marker;
  assert.match(
    initializeFunction,
    new RegExp(`setblock ${log.position.x} ${log.position.y} ${log.position.z} ${log.block.replace(':', '\\:')}`),
  );
  assert.match(
    initializeFunction,
    new RegExp(
      `execute (?:in minecraft\\:overworld )?if block ${log.position.x} ${log.position.y} ${log.position.z} #${log.tag.replace(':', '\\:')} run setblock ${marker.position.x} ${marker.position.y} ${marker.position.z} ${marker.block.replace(':', '\\:')}`,
    ),
    'Paper must resolve minecraft:logs before creating the tag marker',
  );
});

test('reset command validates its project scope and targets only labelled paper_data', async () => {
  const resetScript = await readRepositoryFile('scripts/reset-fixed-world.mjs');

  assert.match(resetScript, /\^mc-agent-m0\(\?:-\[a-z0-9\]\+\)\*\$/);
  assert.match(resetScript, /com\.docker\.compose\.project=/);
  assert.match(resetScript, /com\.docker\.compose\.volume=paper_data/);
  assert.match(resetScript, /paper_data/);
  assert.doesNotMatch(resetScript, /down[^\r\n]*--volumes/);
  assert.doesNotMatch(resetScript, /docker[^'\r\n"]*system[^'\r\n"]*prune/);
  assert.doesNotMatch(resetScript, /volume[^'\r\n"]*prune/);
  assert.match(resetScript, /fixed-world-smoke/);
  const firstVolumeValidation = resetScript.indexOf(
    'const paperDataVolume = findPaperDataVolume(options.projectName);',
  );
  const stopServices = resetScript.indexOf("'stop', '--timeout'");
  assert.ok(firstVolumeValidation >= 0, 'reset must validate the target volume before stopping services');
  assert.ok(stopServices > firstVolumeValidation, 'volume validation must precede service interruption');
  assert.ok(
    [...resetScript.matchAll(/findPaperDataVolume\(/g)].length >= 3,
    'reset must discover once before and once after stopping services',
  );
  assert.match(resetScript, /confirmedPaperDataVolume !== paperDataVolume/);
});

test('Gateway records allowlisted player chat as structured evidence', async () => {
  const [server, chatLog] = await Promise.all([
    readRepositoryFile('services/gateway/src/server.ts'),
    readRepositoryFile('services/gateway/src/chat-log.ts'),
  ]);

  assert.match(server, /\.on\(['"]chat['"]/);
  assert.match(server, /JSON\.stringify/);
  assert.match(server, /createChatLogEvent/);
  assert.doesNotMatch(server, /message\s*,\s*\n\s*\}\)/);
  assert.match(chatLog, /minecraft\.chat\.received/);
  assert.match(chatLog, /message_sha256/);
  assert.match(chatLog, /message_length/);
  assert.doesNotMatch(chatLog, /(?:^|\n)\s*message:/);
});

test('fixed-world smoke imports the CommonJS pathfinder package through its default export', async () => {
  const smoke = await readRepositoryFile('services/gateway/src/fixed-world-smoke.ts');

  assert.match(smoke, /import pathfinderPackage from 'mineflayer-pathfinder'/);
  assert.match(smoke, /const \{ goals, Movements, pathfinder \} = pathfinderPackage/);
  assert.doesNotMatch(smoke, /import \{[^}]*goals[^}]*\} from 'mineflayer-pathfinder'/s);
});

test('fixed-world smoke emits canonical evidence before enforcing baseline assertions', async () => {
  const smoke = await readRepositoryFile('services/gateway/src/fixed-world-smoke.ts');
  const evidenceIndex = smoke.indexOf('FIXED_WORLD_EVIDENCE=');
  const assertionIndex = smoke.indexOf('if (!options.mutateLog)');

  assert.ok(evidenceIndex >= 0, 'smoke must emit evidence');
  assert.ok(assertionIndex >= 0, 'smoke must enforce baseline assertions');
  assert.ok(evidenceIndex < assertionIndex, 'failed baselines must retain their observations');
});

test('fixed-world smoke bounds both goals and delegates every bot to aggregated cleanup', async () => {
  const smoke = await readRepositoryFile('services/gateway/src/fixed-world-smoke.ts');

  assert.equal(
    [...smoke.matchAll(/runPathfinderGoal\(/g)].length,
    2,
    'path target and mutation target must both use the bounded navigation helper',
  );
  assert.ok(
    [...smoke.matchAll(/isBlockGoalReached\(/g)].length >= 2,
    'both resolved goals must be verified against the bot position',
  );
  assert.match(smoke, /FIXED_WORLD_DIAGNOSTIC=/);
  assert.match(smoke, /phase/);
  assert.match(smoke, /observations/);
  assert.match(smoke, /runWithBotLifecycle\(/);
  assert.match(smoke, /phase = 'plugin_load'/);
  assert.ok(
    smoke.indexOf('try {') < smoke.indexOf('bot.loadPlugin(pathfinder)'),
    'plugin loading must be inside the diagnostic execution scope',
  );
  assert.match(smoke, /stop: \(bot\) => bot\.pathfinder\?\.stop\(\)/);
  assert.match(smoke, /quit: \(bot\) => bot\.quit\('fixed-world-smoke-complete'\)/);
});

test('fixed-world E2E cannot skip Docker and owns a unique reset scope', async () => {
  const [rootPackage, e2e] = await Promise.all([
    readRepositoryFile('package.json').then(JSON.parse),
    readRepositoryFile('tests/e2e/fixed-world.e2e.mjs'),
  ]);

  assert.equal(rootPackage.scripts['test:world:e2e'], 'node --test tests/e2e/fixed-world.e2e.mjs');
  assert.match(rootPackage.scripts['world:reset'], /reset-fixed-world\.mjs/);
  assert.doesNotMatch(e2e, /\.skip|SKIP|process\.env.*COMPOSE/i);
  assert.match(e2e, /mc-agent-m0-world-e2e-/);
  assert.match(e2e, /--project-name/);
  assert.match(e2e, /--mutate-log/);
  assert.match(e2e, /notEqual\(mutatedEvidence\.hash, baselineEvidence\.hash/);
  assert.match(e2e, /equal\(resetEvidence\.hash, resetEvidence\.expected_hash/);
  assert.match(e2e, /minecraft\.chat\.received/);
  assert.match(e2e, /message_sha256/);
  assert.match(e2e, /!logs\.includes\(marker\)/);
  assert.match(e2e, /CONNECTION_THROTTLE_BACKOFF_MS\s*=\s*5_000/);
  assert.match(e2e, /delay\(CONNECTION_THROTTLE_BACKOFF_MS\)/);
  assert.match(e2e, /finally/);
  assert.match(e2e, /down.*--volumes.*--remove-orphans/s);
  assert.match(e2e, /AggregateError/);
  for (const resource of ['containers', 'networks', 'volumes']) {
    assert.match(e2e, new RegExp(`label: '${resource}'`));
  }
});

test('fixed-world operations and compatibility decision document the verified workflow', async () => {
  const [operations, composeOperations, decision, docsIndex] = await Promise.all([
    readRepositoryFile('docs/operations/fixed-world.md'),
    readRepositoryFile('docs/operations/compose-baseline.md'),
    readRepositoryFile('docs/decisions/0001-runtime-compatibility.md'),
    readRepositoryFile('docs/README.md'),
  ]);

  assert.match(operations, /npm run test:world:e2e/);
  assert.match(operations, /npm run world:reset -- --project-name mc-agent-m0/);
  assert.match(operations, /f3d63d655a1edf69f4aa0df40f37318d87b51007f6e1fb4c0da10d7ec29c1b73/);
  assert.match(operations, /MC_Agent/);
  assert.match(operations, /MC_Tester/);
  assert.match(operations, /minecraft:logs/);
  assert.match(operations, /paper_data/);
  assert.match(operations, /FIXED_WORLD_EVIDENCE/);
  assert.match(operations, /message_sha256/);
  assert.match(operations, /不写入消息原文/);
  assert.match(operations, /level\.dat.*不存在/s);
  assert.match(operations, /同文件系统 staging/);
  assert.match(composeOperations, /fixed-world\.md/);
  assert.match(docsIndex, /operations\/fixed-world\.md/);
  assert.match(decision, /Status: accepted for the M0 runtime and gameplay baseline\./);
  assert.doesNotMatch(decision, /gameplay smoke tests remain pending/i);
  assert.doesNotMatch(decision, /claims remain pending the fixed-world task/i);
});
