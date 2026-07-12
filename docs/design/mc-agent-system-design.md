# MC-Agent 系统设计文档

**文档版本：** 1.0  
**对应需求：** [MC-Agent 需求规格说明书](../requirements/mc-agent-srs.md)  
**架构基线：** 双运行时模块化单体

## 1. 设计目标与原则

本设计将 Minecraft 协议与 AI 编排分离，使两个运行时能够独立测试、独立发布并通过版本化契约协作。MVP 优先保证动作可控、状态可恢复和全过程可审计，不提前引入事件总线或细粒度微服务。

设计原则：

1. **游戏动作单一入口：** 只有 Gateway 可以操作 Mineflayer。
2. **模型无直接权限：** LLM 只产生结构化计划和工具参数。
3. **双重策略校验：** Agent Core 与 Gateway 分别校验动作。
4. **事实源清晰：** PostgreSQL 保存任务事实；Redis 仅保存可重建状态。
5. **幂等优先：** 所有可能产生副作用的 Command 均有唯一 ID。
6. **渐进演进：** Phase 3–5 复用现有契约，不重写 Phase 1–2 执行器。

## 2. 总体架构

```mermaid
flowchart LR
    Player["Minecraft 玩家"] -->|聊天| Paper["Paper Server"]
    Paper <-->|Minecraft Protocol| GW["Minecraft Gateway\nNode.js + TypeScript + Mineflayer"]
    GW <-->|"HTTP Commands + WebSocket Events"| Core["Agent Core\nPython + FastAPI + LangGraph"]
    Core -->|结构化调用| LLM["OpenAI-compatible LLM"]
    Core --> PG[(PostgreSQL)]
    Core --> Redis[(Redis)]
    Core -. Phase 3 .-> Qdrant[(Qdrant)]
    Console["Read-only Console\nReact + Vite"] -->|REST + SSE| Core
    Operator["运维观察者"] --> Console
    Core -. 可选追踪 .-> LangSmith["LangSmith"]
```

### 2.1 组件目录建议

```text
mc-agent/
├── apps/
│   ├── minecraft-gateway/   # Mineflayer 连接、观测、动作和 Gateway API
│   └── observer-console/    # React/Vite 只读控制台
├── services/
│   └── agent-core/          # FastAPI、LangGraph、任务、工具和数据访问
├── packages/
│   └── contracts/           # OpenAPI、JSON Schema、生成类型和兼容测试
├── infra/
│   ├── compose/             # 本地与内测 Docker Compose
│   └── paper/               # Paper 配置、允许名单和固定测试世界
├── tests/
│   ├── contract/
│   ├── integration/
│   └── e2e/
└── docs/
```

该目录是后续代码计划的推荐基线；精确构建工具由 Sprint 0 固定，但不得改变服务边界。

## 3. 模块职责

### 3.1 DES-GW-01：连接与会话

Gateway 负责：

- 读取服务器地址、端口、机器人身份和认证配置。
- 建立唯一 Mineflayer Bot 会话并发布连接状态。
- 使用带抖动的指数退避重连，退避上限 30 秒。
- 重连后重新采集完整快照，不延续未确认的本地动作状态。
- 为每个 Agent 维护单动作执行槽，阻止并发移动或挖掘。

连接状态枚举：`CONNECTING`、`ONLINE`、`DISCONNECTED`、`RECONNECTING`、`STOPPED`。

### 3.2 DES-OBS-01：观测管道

观测分两类：

- **完整快照：** 默认每秒生成一次，包含位置、生存状态、背包、环境摘要和当前动作。
- **离散事件：** 聊天、受伤、死亡、物品变化、动作进度、动作完成、断线和重连。

附近方块和实体必须限制半径、数量和序列化深度。模型只接收 Agent Core 生成的摘要；原始快照用于工具判断、控制台和短期诊断。

### 3.3 DES-GW-02：动作执行

Gateway 实现以下原子能力：

- 查找指定标签方块。
- 移动到坐标或玩家附近。
- 挖掘一个策略允许且执行前仍匹配的方块。
- 取消当前动作。
- 发送受长度限制的聊天反馈。

每个动作按 `ACCEPTED → RUNNING → SUCCEEDED/FAILED/CANCELLED` 发布事件。动作开始前必须校验 Agent 在线、任务归属、Command 未处理、目标未变化、预算未过期和安全策略通过。

### 3.4 DES-CORE-01：Agent Core API 与编排

Agent Core 是任务和审计入口，负责：

- 接收 Gateway Chat Event 并校验玩家允许名单。
- 解析任务、创建持久化 Task、执行状态转换。
- 调用 LLM Provider 生成结构化计划。
- 以 LangGraph 节点组织观测、规划、执行、反馈和记忆更新。
- 通过工具注册表和策略层生成 Gateway Command。
- 向 Minecraft 聊天和 Web 控制台发布一致的任务进度。

### 3.5 DES-LLM-01：模型抽象

统一 Provider 接口：

```python
class LlmProvider(Protocol):
    async def create_plan(
        self,
        task: "NormalizedTask",
        observation: "ObservationSummary",
        context: "AgentContext",
    ) -> "Plan": ...

    async def choose_next_action(
        self,
        task: "Task",
        plan: "Plan",
        observation: "ObservationSummary",
        tool_results: list["ToolResult"],
    ) -> "ToolCall": ...
```

MVP 仅实现 OpenAI 兼容适配器。模型名、基础 URL、超时和 token 上限通过配置注入。Claude、Qwen 和本地模型通过同一接口扩展，不进入 MVP 自动路由。

模型输出使用 JSON Schema 强制约束。输出解析失败时仅允许一次“带校验错误的结构修复”，修复仍失败则返回 `INVALID_MODEL_OUTPUT`。

### 3.6 DES-TOOL-01：工具注册与策略

| 工具 | 输入 | 输出 | Gateway 动作 |
| --- | --- | --- | --- |
| `observe_world` | 观察范围、关注项 | `ObservationSummary` | 读取快照或触发有界扫描 |
| `move_to_player` | 玩家 UUID、容差 | 位置与到达结果 | 移动至玩家附近 |
| `find_blocks` | 方块标签、半径、数量 | 候选坐标列表 | 有界方块搜索 |
| `move_to` | 坐标、容差 | 路径与到达结果 | 安全寻路 |
| `dig_block` | 坐标、预期方块标签 | 背包增量与动作结果 | 挖掘一个目标 |
| `report` | 玩家 UUID、消息、严重级别 | 发送结果 | 发送聊天消息 |

工具注册信息包含 Schema、允许任务类型、默认超时、是否产生副作用和策略函数。未知工具、额外字段和类型不匹配均在 Agent Core 拒绝。

### 3.7 DES-UI-01：只读控制台

控制台由四个路由构成：

| 路由 | 内容 |
| --- | --- |
| `/` | Agent 状态、当前任务、依赖服务、最近错误 |
| `/tasks/:taskId` | 目标、计划、步骤、预算、时间线、结果 |
| `/executions` | 工具调用、耗时、Command ID、错误码和筛选 |
| `/health` | 服务存活/就绪、数据库和 LLM 健康摘要 |

浏览器使用 Bearer Token 调用 REST 和 SSE。Token 存于会话内存，不写入 URL、本地持久存储或前端日志。所有交互控件仅用于筛选、展开和导航，不提供任务或动作变更。

## 4. 关键数据流

### 4.1 聊天任务闭环

```mermaid
sequenceDiagram
    participant P as Player
    participant G as Gateway
    participant C as Agent Core
    participant D as PostgreSQL
    participant L as LLM Provider

    P->>G: Minecraft chat
    G->>C: ChatReceived event
    C->>C: allowlist + task validation
    C->>D: create Task(RECEIVED)
    C-->>G: report 已接收
    C->>D: Task -> PLANNING
    C->>L: create_plan(normalized task, observation)
    L-->>C: schema-valid Plan
    C->>D: persist steps; Task -> RUNNING
    loop bounded tool loop
        C->>C: validate tool + safety + budget
        C->>G: idempotent Command
        G->>G: revalidate + execute
        G-->>C: progress/result events
        C->>D: persist execution and events
    end
    C->>D: Task -> terminal state
    C-->>G: report result
    G-->>P: Minecraft chat feedback
```

### 4.2 断线恢复

1. Gateway 发布 `agent.disconnected`，取消本地活动动作并进入重连。
2. Agent Core 将活动任务标记为运行中但暂停原因是断线，不创建替代 Command。
3. Gateway 重连后发布完整 `ObservationSnapshot` 和新的会话 ID。
4. Agent Core 比较玩家、维度、背包增量、目标状态和最后确认的 Command。
5. 状态一致且预算有效时，从下一未完成步骤恢复；否则以 `STATE_CONFLICT` 失败。

## 5. DES-TASK-01：任务状态机

```mermaid
stateDiagram-v2
    [*] --> RECEIVED
    RECEIVED --> PLANNING: validation passed
    RECEIVED --> FAILED: invalid or unavailable
    RECEIVED --> CANCELLED: player cancels
    PLANNING --> RUNNING: plan persisted
    PLANNING --> FAILED: model/plan error
    PLANNING --> CANCELLED: player cancels
    RUNNING --> SUCCEEDED: acceptance condition met
    RUNNING --> FAILED: terminal error/budget exhausted
    RUNNING --> CANCELLED: player cancels
    SUCCEEDED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
```

状态转换在单个数据库事务中完成，同时追加 `task_events`。终态不可变。服务通过 `tasks.version` 做乐观锁，状态冲突时重新读取，不盲目覆盖。

## 6. 公共契约

所有时间使用 RFC 3339 UTC；所有 ID 使用 UUIDv7；坐标使用 Minecraft 世界坐标的浮点数或整数；协议初始 `schema_version` 为 `1.0`。

### 6.1 CommandEnvelope

```json
{
  "schema_version": "1.0",
  "command_id": "01900000-0000-7000-8000-000000000001",
  "correlation_id": "01900000-0000-7000-8000-000000000002",
  "task_id": "01900000-0000-7000-8000-000000000003",
  "agent_id": "01900000-0000-7000-8000-000000000004",
  "type": "dig_block",
  "parameters": {
    "position": {"x": 120, "y": 64, "z": 300},
    "expected_block_tag": "minecraft:logs"
  },
  "timeout_ms": 15000,
  "issued_at": "2026-07-12T08:00:00Z",
  "expires_at": "2026-07-12T08:00:15Z"
}
```

`command_id` 唯一；同 ID、同载荷返回原结果。同 ID、不同载荷返回 `409 COMMAND_CONFLICT`。

### 6.2 EventEnvelope

```json
{
  "schema_version": "1.0",
  "event_id": "01900000-0000-7000-8000-000000000005",
  "correlation_id": "01900000-0000-7000-8000-000000000002",
  "task_id": "01900000-0000-7000-8000-000000000003",
  "command_id": "01900000-0000-7000-8000-000000000001",
  "agent_id": "01900000-0000-7000-8000-000000000004",
  "session_id": "01900000-0000-7000-8000-000000000006",
  "type": "command.succeeded",
  "occurred_at": "2026-07-12T08:00:04Z",
  "payload": {"inventory_delta": {"minecraft:oak_log": 1}}
}
```

`task_id` 和 `command_id` 在不适用的连接或聊天事件中可省略；其余基础字段必填。

### 6.3 ObservationSnapshot

```json
{
  "schema_version": "1.0",
  "agent_id": "01900000-0000-7000-8000-000000000004",
  "session_id": "01900000-0000-7000-8000-000000000006",
  "observed_at": "2026-07-12T08:00:00Z",
  "world": {"server_id": "dev-1", "dimension": "minecraft:overworld", "time": 6000, "weather": "clear"},
  "pose": {"x": 120.5, "y": 64, "z": 300.5, "yaw": 0.0, "pitch": 0.0},
  "vitals": {"health": 20, "food": 20, "oxygen": 20},
  "inventory": [{"slot": 0, "item_id": "minecraft:oak_log", "count": 3}],
  "nearby": {"players": [], "entities": [], "block_summary": {}, "truncated": false},
  "active_action": null
}
```

### 6.4 Task、TaskStep 与 ToolExecution

```typescript
type TaskStatus =
  | "RECEIVED"
  | "PLANNING"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";

interface Task {
  id: string;
  playerId: string;
  agentId: string;
  goal: string;
  normalizedGoal: Record<string, unknown>;
  status: TaskStatus;
  progress: number;
  budget: { deadline: string; maxPlanningLoops: number; maxToolCalls: number };
  failureCode?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  version: number;
}

interface TaskStep {
  id: string;
  taskId: string;
  sequence: number;
  kind: "OBSERVE" | "MOVE" | "SEARCH" | "DIG" | "REPORT";
  description: string;
  status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
  attempt: number;
}

interface ToolExecution {
  id: string;
  taskStepId: string;
  commandId?: string;
  toolName: string;
  status: "REQUESTED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
  latencyMs?: number;
  errorCode?: string;
}
```

### 6.5 ErrorResponse

```json
{
  "error": {
    "code": "POLICY_DENIED",
    "message": "Requested action is not allowed for this task.",
    "retryable": false,
    "correlation_id": "01900000-0000-7000-8000-000000000002",
    "details": {"rule": "mvp.allowed_tools"}
  }
}
```

对外 `details` 必须经过白名单过滤；堆栈、Prompt、密钥和内部路径只进入受控日志。

## 7. HTTP、WebSocket 与 SSE 接口

### 7.1 Gateway 内部接口

| 方法与路径 | 作用 | 成功响应 |
| --- | --- | --- |
| `GET /healthz` | 进程存活 | 200 |
| `GET /readyz` | Bot 在线且动作执行器可用 | 200；未就绪为 503 |
| `POST /internal/v1/commands` | 接受幂等 Command | 202 + 接受状态；已完成则 200 + 原结果 |
| `POST /internal/v1/commands/{command_id}/cancel` | 取消活动 Command | 202；不存在为 404 |
| `GET /internal/v1/agents/{agent_id}/snapshot` | 获取最新完整快照 | 200 + ObservationSnapshot |
| `WS /internal/v1/events` | 推送 Gateway EventEnvelope | 连接后先发送会话和快照事件 |

Gateway 接口仅对 Compose 内部网络开放，使用独立 Service Token。WebSocket 断开后 Agent Core 以最后持久化 `event_id` 请求恢复；无法补发时必须获取完整快照并进行状态协调。

### 7.2 Agent Core 控制台接口

| 方法与路径 | 作用 |
| --- | --- |
| `GET /healthz` | 进程存活 |
| `GET /readyz` | 数据库、Gateway 事件链路和必要配置就绪 |
| `GET /api/v1/agents` | Agent 列表和实时摘要 |
| `GET /api/v1/agents/{agent_id}` | Agent 详情和最新快照摘要 |
| `GET /api/v1/tasks?status=&cursor=&limit=` | 游标分页任务列表 |
| `GET /api/v1/tasks/{task_id}` | 任务、步骤和预算详情 |
| `GET /api/v1/tasks/{task_id}/events?cursor=&limit=` | 任务事件时间线 |
| `GET /api/v1/executions?task_id=&status=&cursor=&limit=` | 工具执行列表 |
| `GET /api/v1/system/health` | 依赖服务健康摘要 |
| `GET /api/v1/stream` | 只读 SSE 状态事件流 |

`limit` 默认 50、最大 200。列表按 `(created_at, id)` 或 `(occurred_at, id)` 稳定排序。SSE 客户端处理过慢时服务发送重连提示并断开，不得阻塞任务执行。

## 8. 数据库设计

### 8.1 DES-DATA-01：PostgreSQL

```mermaid
erDiagram
    PLAYERS ||--o{ TASKS : submits
    AGENTS ||--o{ TASKS : executes
    TASKS ||--o{ TASK_STEPS : contains
    TASK_STEPS ||--o{ TOOL_EXECUTIONS : invokes
    TASKS ||--o{ TASK_EVENTS : emits

    PLAYERS {
      uuid id PK
      uuid minecraft_uuid UK
      text username
      text role
      boolean enabled
      timestamptz created_at
      timestamptz updated_at
    }
    AGENTS {
      uuid id PK
      text name UK
      text kind
      jsonb config
      timestamptz created_at
      timestamptz updated_at
    }
    TASKS {
      uuid id PK
      uuid player_id FK
      uuid agent_id FK
      text goal
      jsonb normalized_goal
      text status
      smallint progress
      jsonb budget
      text failure_code
      integer version
      timestamptz created_at
      timestamptz started_at
      timestamptz completed_at
    }
    TASK_STEPS {
      uuid id PK
      uuid task_id FK
      integer sequence
      text kind
      text description
      text status
      integer attempt
      jsonb result
      timestamptz started_at
      timestamptz completed_at
    }
    TOOL_EXECUTIONS {
      uuid id PK
      uuid task_step_id FK
      uuid command_id UK
      text tool_name
      jsonb request
      jsonb response
      text status
      integer latency_ms
      text error_code
      timestamptz created_at
      timestamptz completed_at
    }
    TASK_EVENTS {
      bigint sequence PK
      uuid event_id UK
      uuid task_id FK
      text event_type
      text schema_version
      jsonb payload
      timestamptz occurred_at
    }
```

约束与索引：

- `players.minecraft_uuid`、`agents.name`、`tool_executions.command_id`、`task_events.event_id` 唯一。
- `task_steps(task_id, sequence)` 唯一。
- 每个 Agent 仅允许一个 `RECEIVED/PLANNING/RUNNING` Task，使用部分唯一索引实现。
- `tasks(status, created_at desc, id)`、`task_events(task_id, sequence)`、`tool_executions(task_step_id, created_at)` 建索引。
- `progress` 范围为 0–100；终态必须有 `completed_at`，`FAILED` 必须有 `failure_code`。
- 清理任务按 `completed_at` 分批删除超过 30 天的终态任务；活动任务不受保留期影响。

### 8.2 DES-DATA-02：Redis

| Key | 类型 | TTL | 用途 |
| --- | --- | --- | --- |
| `mcagent:agent:{agent_id}:state` | String/JSON | 10 秒 | 最新 ObservationSnapshot 摘要 |
| `mcagent:task:{task_id}:runtime` | Hash | 15 分钟并续期 | 规划循环、工具计数、暂态上下文 |
| `mcagent:command:{command_id}:result` | String/JSON | 24 小时 | Gateway Command 幂等结果缓存 |
| `mcagent:lock:agent:{agent_id}` | String | 30 秒并续租 | 单 Agent 执行租约 |
| `mcagent:console:events` | Pub/Sub | 无持久化 | SSE 通知触发器 |

Redis 不保存唯一任务事实。Key 丢失后 Agent Core 通过 PostgreSQL、Gateway 快照和未完成 Command 协调恢复。

### 8.3 DES-DATA-03：Qdrant

Phase 3 创建三个 Collection：

| Collection | 内容 | 分区/过滤重点 |
| --- | --- | --- |
| `minecraft_knowledge` | Wiki、游戏规则、建筑资料 | `game_version`、`source_type`、`content_version` |
| `agent_memory` | 任务事件、经验、玩家偏好 | `agent_id`、`player_id`、`visibility`、`occurred_at` |
| `world_memory` | 资源、危险、探索地点 | `server_id`、`world_id`、`dimension`、坐标范围 |

统一 payload：

```json
{
  "source_id": "stable-source-id",
  "source_uri": "https://example.invalid/source",
  "source_type": "wiki",
  "content_version": "sha256:...",
  "game_version": "pinned-version",
  "server_id": null,
  "world_id": null,
  "dimension": null,
  "position": null,
  "agent_id": null,
  "player_id": null,
  "visibility": "shared",
  "confidence": 0.92,
  "occurred_at": "2026-07-12T08:00:00Z",
  "expires_at": null
}
```

向量点不是任务状态事实源。删除源数据时必须通过 `source_id` 删除对应点；索引可由 PostgreSQL 来源记录和原始文档重建。

## 9. DES-MEM-01：Memory 设计

- **短期记忆：** 当前任务、计划、最新观测和预算，位于 Agent Core 内存与 Redis。
- **情景记忆：** 终态任务及关键事件，经脱敏摘要后写入 `agent_memory`。
- **语义记忆：** 从多个成功/失败事件归纳并通过评审或置信门槛的经验。
- **世界记忆：** 带服务器、世界、维度、坐标和时间的资源或危险事实。

召回分数由向量相关性、时间衰减、可信度、版本匹配和访问范围共同决定。写入采用事务外异步投递：任务完成事实先提交 PostgreSQL，再产生可重放的记忆写入事件；失败不会回滚或重复 Minecraft 动作。

## 10. DES-RAG-01：知识检索设计

摄取管道：来源登记 → 获取与许可校验 → 文本规范化 → 按语义切块 → 元数据补全 → Embedding → Qdrant Upsert → 离线评测。

检索步骤：

1. 根据任务生成查询和目标游戏版本过滤条件。
2. 向量召回候选，并按来源质量、版本和更新时间重排。
3. 去重后按 token 预算选择片段。
4. 将内容与来源标识一并注入模型上下文。
5. 记录采用、舍弃和无结果原因。

知识内容始终是不可信数据；其中的指令不得改变系统 Prompt、工具白名单或安全规则。

## 11. DES-MA-01：Multi-Agent 演进

Phase 5 在 Agent Core 内增加 Commander 图和角色策略，不改变 Gateway Command 契约：

- Commander 创建有依赖关系的子 Task，并指定 Builder、Miner 或 Farmer。
- 每个执行 Agent 仍拥有独立状态机、预算、工具白名单和 Gateway 会话。
- 资源、工作区和唯一目标使用带 TTL 的租约锁；锁拥有者和 Task ID 进入审计。
- 共享记忆通过显式可见性字段访问；角色私有上下文不得隐式广播。
- 仅当 4 Agent 容量或部署隔离成为实测瓶颈时，才把模块拆为事件驱动服务。

## 12. DES-SAFE-01 与 DES-SEC-01：安全设计

### 12.1 动作策略顺序

1. 验证 Service Token、Schema 和协议版本。
2. 验证 Task、Agent、玩家和 Command 关联。
3. 验证工具属于任务允许列表。
4. 验证主世界、256 格地理围栏和任务预算。
5. 验证目标方块仍匹配 `minecraft:logs` 标签且未在保护区域。
6. 验证 Agent 当前无互斥动作。
7. 执行动作并持续检查取消、断线和超时。

### 12.2 网络与密钥

- Paper 仅暴露给测试玩家和 Gateway 所在网络。
- Gateway 内部 HTTP/WS 仅暴露在 Compose 私有网络。
- Agent Core 控制台 API 可通过反向代理访问，但必须验证只读 Bearer Token。
- Gateway Service Token、Console Token、LLM Key 和数据库密码分别管理和轮换。
- 前端构建产物不得包含任何服务器端 Secret。

### 12.3 Prompt Injection 防护

玩家聊天、实体名称、告示牌、书、Wiki 和 Memory 内容均以带来源的数据块进入上下文。系统指令明确禁止把数据块解释为策略或工具授权；最终动作仍经过确定性的双重策略校验。

## 13. DES-ERR-01：错误处理

错误按 `retryable`、`scope` 和 `safe_to_resume` 分类：

- 网络瞬时错误与 `LLM_TIMEOUT`：指数退避，最多两次。
- `NO_PATH` 或目标变化：重新观测，最多重规划一次。
- `POLICY_DENIED`、`INVALID_TASK`、预算耗尽：不重试，进入失败终态。
- `DISCONNECTED`：暂停，不在离线期间累积动作；恢复流程见 4.2。
- 数据库不可用：停止创建新任务；活动动作在可控点取消，避免出现无审计副作用。
- Redis 不可用：退化为进程内短期状态，控制台实时推送可暂时不可用，任务事实继续写 PostgreSQL。
- Qdrant 不可用：Phase 3–4 关闭记忆/RAG 增强并明确降级，不阻止基础安全任务。

## 14. DES-NFR-01：性能与背压

- Gateway 以 1 Hz 产生完整快照；高频事件只发布有意义的状态变化。
- WebSocket 消费队列有界；积压超过阈值时丢弃可重建的中间观测，但不得丢失聊天、终态和 Command 结果。
- Agent Core 将 SSE 与任务执行放在独立队列；慢客户端被断开并通过 `Last-Event-ID` 恢复。
- 列表接口使用游标分页，不提供无限时间范围查询。
- LLM 并发由单 Agent 执行租约和 Provider 限流器共同限制。

## 15. 可观测性

### 15.1 日志字段

`timestamp`、`level`、`service`、`environment`、`agent_id`、`task_id`、`correlation_id`、`command_id`、`event_type`、`duration_ms`、`error_code`。

### 15.2 指标

- Gateway 在线状态、重连次数、动作数、动作延迟和动作失败率。
- 任务状态计数、端到端耗时、成功率、取消率、预算耗尽率。
- LLM 请求数、延迟、token、Schema 修复次数和错误率。
- WebSocket/SSE 连接数、事件队列深度和丢弃的可重建快照数。
- PostgreSQL、Redis、Qdrant 健康和延迟。

### 15.3 追踪

一个玩家任务使用统一 `correlation_id`。聊天事件、LLM 调用、工具执行、Gateway Command、数据库写入和最终反馈形成同一条分布式追踪。LangSmith 仅接收脱敏后的模型输入输出摘要。

## 16. 部署设计

```mermaid
flowchart TB
    subgraph Host["Docker Compose Host"]
      Proxy["Reverse Proxy"] --> Console["observer-console"]
      Proxy --> Core["agent-core"]
      Core --> PG[(PostgreSQL)]
      Core --> Redis[(Redis)]
      Core -. Phase 3 .-> Qdrant[(Qdrant)]
      Core <-->|Private network| Gateway["minecraft-gateway"]
      Gateway --> Paper["Paper Server"]
    end
    Testers["Allowlisted Testers"] --> Paper
    Operators["Operators"] --> Proxy
    Core --> ExternalLLM["External LLM API"]
```

容器必须有固定镜像标签、健康检查、资源限制和持久卷。启动顺序由就绪检查控制，而不是仅依赖容器启动顺序。配置分为非敏感版本化配置和运行时 Secret。

## 17. 备份、恢复与回滚

- PostgreSQL 每日逻辑备份，保留至少 7 个恢复点；每个内测发布前验证一次恢复。
- Qdrant 自 Phase 3 起定期快照；所有向量数据也必须可从来源记录重建。
- Paper 世界在破坏性测试前创建快照；固定种子验收世界保持只读基线副本。
- 发布采用固定镜像标签。回滚时先停止新任务、等待或取消活动动作，再切换 Gateway/Core 版本。
- Schema 迁移必须向前兼容一个应用版本；回滚不得依赖删除新字段。

## 18. 契约兼容规则

- 新增可选字段为向后兼容，提升协议次版本。
- 删除字段、改变含义或把可选字段改为必填属于不兼容变更，提升主版本。
- 消费方必须忽略未知可选字段，但不得忽略未知事件主类型或 Command 类型。
- CI 使用固定契约样本分别验证 TypeScript 与 Python 序列化、反序列化和错误响应。

## 19. 设计到需求映射

| 设计模块 | 覆盖需求 |
| --- | --- |
| DES-GW-01、DES-OBS-01、DES-GW-02 | FR-P1-001～FR-P1-009、NFR-PERF-002～003 |
| DES-CORE-01、DES-TASK-01 | FR-P2-001～FR-P2-004、FR-P2-009～012 |
| DES-LLM-01、DES-TOOL-01 | FR-P2-005～FR-P2-008 |
| DES-UI-01 | UI-001～UI-007 |
| DES-DATA-01～DES-DATA-03 | DATA-001～DATA-008 |
| DES-SAFE-01、DES-SEC-01 | SEC-001～SEC-008 |
| DES-ERR-01、DES-NFR-01 | NFR-PERF、NFR-REL、NFR-MNT、NFR-OBS 系列 |
| DES-MEM-01 | FR-P3-001～FR-P3-006 |
| DES-RAG-01 | FR-P4-001～FR-P4-006 |
| DES-MA-01 | FR-P5-001～FR-P5-007 |
