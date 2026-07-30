import { readFile } from 'node:fs/promises';
import { createBot, type Bot } from 'mineflayer';
import pathfinderPackage from 'mineflayer-pathfinder';
import {
  buildSemanticWorldState,
  canonicalJson,
  hashSemanticWorldState,
  isBlockGoalReached,
  parseFixedWorldManifest,
  runWithBotLifecycle,
  runPathfinderGoal,
  type BlockPosition,
} from './fixed-world.js';

const { goals, Movements, pathfinder } = pathfinderPackage;
const DEFAULT_MANIFEST_PATH = '/opt/mc-agent/fixed-world/scenario.v1.json';
const DEFAULT_TIMEOUT_MS = 30_000;
const NAVIGATION_TIMEOUT_MS = 20_000;

type SmokeOptions = {
  chatMarker?: string;
  mutateLog: boolean;
};

function parseOptions(arguments_: string[]): SmokeOptions {
  const options: SmokeOptions = { mutateLog: false };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--mutate-log') {
      options.mutateLog = true;
    } else if (argument === '--chat-marker') {
      const marker = arguments_[index + 1];
      if (!marker || marker.startsWith('--')) throw new Error('--chat-marker requires a value');
      if (!/^[a-z0-9-]{1,80}$/i.test(marker)) {
        throw new Error('--chat-marker must contain only letters, numbers, and hyphens');
      }
      options.chatMarker = marker;
      index += 1;
    } else {
      throw new Error(`unknown argument: ${argument}`);
    }
  }
  return options;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForSpawn(bot: Bot, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('timed out waiting for tester spawn')), timeoutMs);
    timeout.unref?.();

    bot.once('spawn', () => {
      clearTimeout(timeout);
      resolve();
    });
    bot.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    bot.once('kicked', (reason) => {
      clearTimeout(timeout);
      reject(new Error(`tester was kicked: ${String(reason)}`));
    });
  });
}

function blockPosition(bot: Bot, position: BlockPosition) {
  return bot.entity.position.offset(
    position.x - bot.entity.position.x,
    position.y - bot.entity.position.y,
    position.z - bot.entity.position.z,
  );
}

async function observeBlock(bot: Bot, position: BlockPosition, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const block = bot.blockAt(blockPosition(bot, position));
    if (block) return block;
    await delay(100);
  }
  throw new Error(`timed out observing block at ${position.x},${position.y},${position.z}`);
}

function namespacedBlockName(name: string): string {
  return name.includes(':') ? name : `minecraft:${name}`;
}

async function run(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const manifestPath = process.env.FIXED_WORLD_MANIFEST ?? DEFAULT_MANIFEST_PATH;
  const manifest = parseFixedWorldManifest(JSON.parse(await readFile(manifestPath, 'utf8')));
  const tester = manifest.allowlisted_players.find(({ role }) => role === 'tester');
  if (!tester) throw new Error('fixed-world manifest does not define a tester');

  await runWithBotLifecycle(
    () => createBot({
      host: process.env.MINECRAFT_HOST ?? 'paper',
      port: Number.parseInt(process.env.MINECRAFT_PORT ?? '25565', 10),
      username: tester.name,
      version: manifest.minecraft.version,
      auth: 'offline',
    }),
    async (bot) => {
      let phase = 'plugin_load';
      let pathReached = false;
      const observations: Record<string, string> = {};

      try {
        bot.loadPlugin(pathfinder);
        phase = 'spawn';
        await waitForSpawn(bot);

        const movements = new Movements(bot);
        movements.canDig = false;
        movements.allow1by1towers = false;
        movements.allowParkour = false;
        bot.pathfinder.setMovements(movements);
        phase = 'path_target';
        await runPathfinderGoal(
          () => bot.pathfinder.goto(new goals.GoalNear(
            manifest.path_target.x,
            manifest.path_target.y,
            manifest.path_target.z,
            manifest.path_target.tolerance,
          )),
          () => bot.pathfinder.stop(),
          { phase, timeoutMs: NAVIGATION_TIMEOUT_MS },
        );
        pathReached = isBlockGoalReached(
          bot.entity.position,
          manifest.path_target,
          manifest.path_target.tolerance,
        );
        if (!pathReached) throw new Error('pathfinder resolved outside the fixed target');

        if (options.chatMarker) {
          phase = 'chat';
          bot.chat(options.chatMarker);
          await delay(250);
        }

        if (options.mutateLog) {
          phase = 'log_target';
          await runPathfinderGoal(
            () => bot.pathfinder.goto(new goals.GoalNear(
              manifest.log_probe.position.x,
              manifest.log_probe.position.y,
              manifest.log_probe.position.z,
              1,
            )),
            () => bot.pathfinder.stop(),
            { phase, timeoutMs: NAVIGATION_TIMEOUT_MS },
          );
          if (!isBlockGoalReached(bot.entity.position, manifest.log_probe.position, 1)) {
            throw new Error('pathfinder resolved outside the log target');
          }
          phase = 'mutate_log';
          const logBlock = await observeBlock(bot, manifest.log_probe.position);
          if (namespacedBlockName(logBlock.name) !== manifest.log_probe.block) {
            throw new Error(`cannot mutate ${manifest.log_probe.block}; observed ${logBlock.name}`);
          }
          await bot.dig(logBlock, true);
        }

        phase = 'observe';
        for (const probe of manifest.semantic_state.probes) {
          const block = await observeBlock(bot, probe.position);
          observations[probe.role] = namespacedBlockName(block.name);
        }

        const state = buildSemanticWorldState(manifest, observations);
        const hash = hashSemanticWorldState(state);
        const evidence = {
          schema_version: 1,
          scenario_id: manifest.scenario_id,
          expected_hash: manifest.semantic_state.expected_hash,
          hash,
          observations,
          path_reached: pathReached,
          tag_marker_verified: observations.tag_marker === manifest.tag_marker.block,
          chat_marker: options.chatMarker ?? null,
          mutation: options.mutateLog ? 'log_removed' : null,
        };
        process.stdout.write(`FIXED_WORLD_EVIDENCE=${canonicalJson(evidence)}\n`);

        if (!options.mutateLog) {
          for (const probe of manifest.semantic_state.probes) {
            if (observations[probe.role] !== probe.expected_block) {
              throw new Error(
                `${probe.role} expected ${probe.expected_block}, observed ${observations[probe.role]}`,
              );
            }
          }
          if (hash !== manifest.semantic_state.expected_hash) {
            throw new Error(`semantic hash mismatch: expected ${manifest.semantic_state.expected_hash}, got ${hash}`);
          }
          if (!evidence.path_reached) throw new Error('pathfinder did not reach the fixed target');
          if (!evidence.tag_marker_verified) throw new Error('minecraft:logs tag marker was not observed');
        }
      } catch (error) {
        const entity = bot.entity as Bot['entity'] | undefined;
        process.stderr.write(`FIXED_WORLD_DIAGNOSTIC=${canonicalJson({
          schema_version: 1,
          scenario_id: manifest.scenario_id,
          phase,
          position: entity
            ? { x: entity.position.x, y: entity.position.y, z: entity.position.z }
            : null,
          observations,
          error: error instanceof Error ? error.message : String(error),
        })}\n`);
        throw error;
      }
    },
    {
      stop: (bot) => bot.pathfinder?.stop(),
      quit: (bot) => bot.quit('fixed-world-smoke-complete'),
    },
  );
}

run().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
