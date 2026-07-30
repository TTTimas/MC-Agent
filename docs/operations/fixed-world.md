# M0 固定测试世界

固定测试世界是 Minecraft/Paper/Mineflayer 兼容性基线的可复现验收环境。唯一规范源为
`infra/paper/fixed-world/scenario.v1.json`；Paper 镜像携带只读 datapack，并且只在新的
`paper_data` 卷中安装它。已有世界不会被镜像启动过程覆盖。

## 一条命令验收

```sh
npm run test:world:e2e
```

该命令使用唯一 Compose project 启动真实容器，依次验证：

1. `MC_Tester` 被放置到固定出生点并通过 Pathfinder 到达目标坐标；
2. 玩家聊天以 `minecraft.chat.received` 结构化事件进入 Gateway，但不保留消息原文；
3. `minecraft:oak_log` 属于 `minecraft:logs`，并生成绿宝石标签探针；
4. 基线语义哈希与清单一致；
5. 挖掉原木后哈希改变且探针变为 `minecraft:air`；
6. 删除并重建世界卷后哈希恢复；
7. 无论验收成功或失败，都删除该测试 project 的容器、网络和卷。

每次寻路有 20 秒硬超时。测试在重复使用 `MC_Tester` 前等待 5 秒，以保留 Paper 的连接
节流保护。失败时先输出 `FIXED_WORLD_DIAGNOSTIC`，其中包含阶段、玩家位置、已获得的探针
和错误；成功的每个世界检查输出一行 `FIXED_WORLD_EVIDENCE`。

聊天审计事件只记录 `username`、消息 UTF-8 SHA-256（`message_sha256`）和 Unicode
码点数量（`message_length`）。Gateway 不写入消息原文；E2E 使用测试标记的预期哈希证明
消息送达，并明确检查日志中不存在该标记原文。

## 本地启动与重置

使用固定 project 名启动，确保重置命令能准确找到目标资源：

```sh
POSTGRES_PASSWORD="$(openssl rand -hex 32)" npm run compose -- --project-name mc-agent-m0 --file infra/compose/compose.yaml up --build --wait
```

将游戏世界恢复到规范基线：

```sh
npm run world:reset -- --project-name mc-agent-m0
```

启动时的 `POSTGRES_PASSWORD` 是当前 Compose 会话专用的 32 字节临时值；不要把值写进命令、历史或
日志。对已有 PostgreSQL 卷执行 `world:reset` 时必须在同一 shell 继承当前会话值，脚本会校验其
高熵格式并复用以保持数据库认证连续性；若未设置则仅适用于新数据库卷，脚本会生成临时值。

重置脚本只接受 `^mc-agent-m0(?:-[a-z0-9]+)*$` 且不超过 63 个字符的 project 名。它停止
并移除该 project 的 Paper、入口代理、Gateway 和 Agent Core，只删除同时带有该 project
标签和 `com.docker.compose.volume=paper_data` 标签、且名称恰好为
`<project>_paper_data` 的单个卷。PostgreSQL、Redis、其他 Compose project 和未匹配卷
不在删除范围内。脚本随后重启服务并运行固定世界 smoke；任一校验失败都会返回非零状态。

如镜像已经构建，可使用：

```sh
npm run world:reset -- --project-name mc-agent-m0 --no-build
```

## 规范场景

| 项目 | 固定值 |
| --- | --- |
| Minecraft / Paper | `1.21.4` / build `227` |
| 世界 / 维度 / 种子 | `world` / `minecraft:overworld` / `8675309` |
| 允许身份 | `MC_Agent`、`MC_Tester` |
| 石质平台 | `(0,80,0)` 到 `(12,80,5)` |
| 固定出生点 | `(1.5,81,2.5)` |
| 寻路目标 | `(5,81,2)`，半径 `1` |
| 原木探针 | `(8,81,2)`，`minecraft:oak_log` |
| 标签标记 | `(8,82,2)`，`minecraft:emerald_block` |
| 预期语义哈希 | `f3d63d655a1edf69f4aa0df40f37318d87b51007f6e1fb4c0da10d7ec29c1b73` |

datapack 只对清单中的精确身份 `MC_Agent` 和 `MC_Tester` 执行一次固定出生放置，并用
`mc_agent_fixed_spawned` 实体标签防止重复传送。重建 `paper_data` 会同时清除玩家数据和该
标签，使下一轮从相同状态开始。

当且仅当 `world/level.dat` 不存在时，入口脚本在目标父目录创建同文件系统 staging，从
镜像内不可变来源复制完整 datapack 和场景清单，恢复所有者写权限并校验关键函数文件，再
通过受控 rename 替换精确 fixture 路径。若上次启动中断，下一次会恢复 previous 副本后
重试。`level.dat` 已存在时，不复制、修复或替换任何世界 fixture 内容。

## 语义哈希定义

哈希算法为 SHA-256。输入不是整个世界文件，而是以下语义状态的规范 JSON：

- 清单 schema、场景 ID 与场景版本；
- 锁定的 Minecraft、Paper、世界、种子和维度字段；
- 固定出生点和寻路目标坐标；
- 按清单顺序排列的探针角色、坐标和实际观测方块。

对象键递归按字典序排序，数组顺序保持不变，再对无额外空白的 UTF-8 JSON 求 SHA-256。
因此哈希可稳定检测验收所关心的方块语义变化，但不能替代完整世界文件备份或区块校验。
修改上述字段、探针顺序或预期方块时，必须有意更新清单版本和预期哈希，并重跑真实 E2E。

## 停止环境

```sh
npm run compose -- --project-name mc-agent-m0 --file infra/compose/compose.yaml down --volumes --remove-orphans
```

`--volumes` 会删除该 project 的全部数据卷，仅在明确不再需要本地数据库数据时使用。日常
固定世界恢复应使用范围更窄的 `world:reset` 命令。
