# Generated from infra/paper/fixed-world/scenario.v1.json; enforced by fixed-world.test.mjs.
execute in minecraft:overworld run fill 0 80 0 12 80 5 minecraft:stone
execute in minecraft:overworld run fill 0 81 0 12 85 5 minecraft:air
execute in minecraft:overworld run setworldspawn 1 81 2
execute in minecraft:overworld run setblock 8 81 2 minecraft:oak_log
execute in minecraft:overworld run setblock 8 82 2 minecraft:air
execute in minecraft:overworld if block 8 81 2 #minecraft:logs run setblock 8 82 2 minecraft:emerald_block
execute in minecraft:overworld if block 8 81 2 #minecraft:logs if block 8 82 2 minecraft:emerald_block run data modify storage mc_agent:fixed_world initialized set value 1b
