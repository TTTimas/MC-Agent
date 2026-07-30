# First-tick initialization avoids Paper's pre-world resource-load phase.
execute unless data storage mc_agent:fixed_world initialized run function mc_agent:initialize

# Allowlisted fixture identities are placed once so the smoke test does not depend on vanilla safe-spawn selection.
execute as @a[name=MC_Agent,tag=!mc_agent_fixed_spawned] in minecraft:overworld run tp @s 1.5 81 2.5
tag @a[name=MC_Agent,tag=!mc_agent_fixed_spawned] add mc_agent_fixed_spawned
execute as @a[name=MC_Tester,tag=!mc_agent_fixed_spawned] in minecraft:overworld run tp @s 1.5 81 2.5
tag @a[name=MC_Tester,tag=!mc_agent_fixed_spawned] add mc_agent_fixed_spawned
