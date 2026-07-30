# MC-Agent 文档中心

本目录是 **Minecraft Autonomous AI Civilization（MC-Agent）** 的产品与工程基线。文档面向产品、研发、测试和运维人员，描述完整 Phase 1–5 路线，并将 Phase 1–2 细化到可直接开发和验收的程度。

## 文档导航

| 文档 | 作用 | 主要读者 |
| --- | --- | --- |
| [需求规格说明书](requirements/mc-agent-srs.md) | 定义范围、功能、界面、性能、安全和验收标准 | 产品、研发、测试、项目负责人 |
| [系统设计文档](design/mc-agent-system-design.md) | 定义架构、接口、数据模型、部署、错误处理和演进路径 | 架构师、研发、测试、运维 |
| [开发计划](plans/mc-agent-development-plan.md) | 定义 16 周路线、任务分工、资源、依赖、风险和里程碑门禁 | 项目负责人、全体研发、测试、运维 |
| [M0 Compose 运维基线](operations/compose-baseline.md) | 定义受限网络、镜像锁定、启动与停止流程 | 研发、测试、运维 |
| [M0 固定测试世界](operations/fixed-world.md) | 定义固定坐标、语义哈希、真实 E2E 与安全重置流程 | Minecraft 工程师、测试、运维 |
| [M0 安全与密钥基线](operations/security-baseline.md) | 定义运行时 Secret、扫描、网络允许名单、轮换和应急处置 | 研发、测试、运维 |

## 已批准决策

| 决策 | 结论 |
| --- | --- |
| 产品定位 | 受信任测试者使用的内测原型 |
| 文档深度 | 全产品统一规格；Phase 1–2 实施级详设 |
| 系统边界 | Node/TypeScript Mineflayer Gateway + Python/FastAPI/LangGraph Agent Core |
| 用户入口 | Minecraft 聊天负责下达任务；Web 控制台只读观测 |
| MVP 容量 | 单 Minecraft 世界、1 个执行 Agent、最多 5 名测试玩家 |
| MVP 任务 | 观察并汇报、移动到玩家、收集 1–16 个原木 |
| LLM 策略 | 统一 Provider 接口；默认使用 OpenAI 兼容 API |
| 数据职责 | PostgreSQL 为审计事实源；Redis 为短期实时状态；Qdrant 自 Phase 3 启用 |
| 团队与周期 | 6 人团队，16 周上限，第 6 周交付 MVP |

## 核心术语

| 术语 | 定义 |
| --- | --- |
| Agent | 由系统控制的 Minecraft 机器人角色及其 Agent Core 逻辑 |
| Gateway | 基于 Mineflayer 的 Node.js 服务，负责连接 Minecraft、观测世界和执行原子动作 |
| Agent Core | 基于 FastAPI 与 LangGraph 的 Python 服务，负责任务、规划、工具编排和审计 |
| Observation | 某一时刻 Agent 可感知的世界、角色和任务状态快照 |
| Tool | Agent Core 可调用的受控能力；工具不会绕过 Gateway 直接操作游戏协议 |
| Task | 玩家提交、由单个执行 Agent 完成的有界目标 |
| Command | Agent Core 发送给 Gateway 的幂等动作请求 |
| Event | Gateway 或 Agent Core 产生的版本化状态变化记录 |
| RAG | 从版本化知识库检索相关内容并注入模型上下文的流程 |
| Episodic Memory | Agent 对历史任务、结果、失败和经验的事件记忆 |
| Semantic Memory | 可跨任务复用的游戏知识和归纳经验 |

## 需求追踪矩阵

下表提供一级追踪。更细的字段、状态和测试数据见对应文档章节。

| 需求范围 | 设计模块 | 验收场景 | 里程碑 |
| --- | --- | --- | --- |
| FR-P1-001～FR-P1-003 连接与重连 | DES-GW-01、DES-OBS-01 | AT-P1-001、AT-FAIL-001 | M1 |
| FR-P1-004～FR-P1-006 世界观测 | DES-OBS-01、DES-DATA-02 | AT-P1-002、AT-NFR-001 | M1 |
| FR-P1-007～FR-P1-009 移动与动作 | DES-GW-02、DES-SAFE-01 | AT-P1-003、AT-FAIL-002 | M1 |
| FR-P2-001～FR-P2-004 聊天与任务 | DES-CORE-01、DES-TASK-01 | AT-MVP-001、AT-FAIL-003 | M2 |
| FR-P2-005～FR-P2-008 LLM 与工具 | DES-LLM-01、DES-TOOL-01 | AT-MVP-002、AT-MVP-003 | M2 |
| FR-P2-009～FR-P2-012 反馈、取消与恢复 | DES-TASK-01、DES-ERR-01 | AT-MVP-004、AT-FAIL-004 | M2 |
| UI-001～UI-007 用户界面 | DES-UI-01 | AT-UI-001～AT-UI-004 | M2 |
| SEC-001～SEC-008 安全与权限 | DES-SAFE-01、DES-SEC-01 | AT-SEC-001～AT-SEC-004 | M2/M6 |
| DATA-001～DATA-008 数据与审计 | DES-DATA-01～DES-DATA-03 | AT-DATA-001～AT-DATA-004 | M2/M3 |
| NFR-PERF-001～NFR-PERF-006 性能 | DES-NFR-01 | AT-NFR-001～AT-NFR-004 | M2/M6 |
| NFR-REL-001～NFR-REL-004 可靠性 | DES-ERR-01、DES-DATA-01 | AT-NFR-002、AT-DATA-001～AT-DATA-003 | M2/M6 |
| NFR-MNT-001～NFR-MNT-002 可维护性 | 公共契约、契约兼容规则 | AT-NFR-005 | M0/M2 |
| NFR-OBS-001～NFR-OBS-003 可观测性 | 设计文档第 15 节 | AT-NFR-006 | M2/M6 |
| FR-P3-001～FR-P3-006 Memory | DES-MEM-01、DES-DATA-03 | AT-P3-001～AT-P3-003 | M3 |
| FR-P4-001～FR-P4-006 RAG | DES-RAG-01 | AT-P4-001～AT-P4-003 | M4 |
| FR-P5-001～FR-P5-007 Multi-Agent | DES-MA-01 | AT-P5-001～AT-P5-004 | M5 |

## 文档治理

- 需求编号发布后不得复用；删除的编号保留并标记废弃。
- 公共接口发生不兼容变更时提升主版本；新增可选字段时提升次版本。
- 每个合并请求必须同步更新受影响的需求、设计、测试和里程碑追踪。
- 精确的 Minecraft、Paper、Mineflayer、Node.js、Python 和依赖版本由 Sprint 0 兼容性测试确定，并写入锁文件和发布记录。
- 本文档集以简体中文为准；接口字段、枚举和错误码使用英文，避免跨语言歧义。
