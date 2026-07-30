# M0 安全与密钥基线

本文规定内测原型在本地、CI 和预发布环境中的密钥边界。测试环境使用临时高熵值；任何真实生产凭据都不得提交到仓库、写入镜像层、命令历史或结构化日志。

## 当前接线

| 密钥 | 当前用途 | 注入方式 | 记录策略 |
| --- | --- | --- | --- |
| `POSTGRES_PASSWORD` | PostgreSQL 与 Agent Core 的本地认证 | Compose runtime secret，文件路径为 `/run/secrets/postgres_password` | 只记录是否成功读取，不记录值 |

Compose 的 `secrets.postgres_password.environment` 只从进程环境读取运行时值；服务环境区只出现 `POSTGRES_PASSWORD_FILE`，不出现原始密码。Core 启动和 `/readyz` 会读取该文件，限制大小、UTF-8 和控制字符，并使用值执行 PostgreSQL `SELECT 1`。启动示例应先在当前 shell 生成一次高熵值，再在命令完成后清除环境变量：

```sh
POSTGRES_PASSWORD="$(openssl rand -hex 32)" npm run compose -- --project-name mc-agent-m0 --file infra/compose/compose.yaml up --build --wait
```

所有本地 Compose 操作必须通过 `npm run compose` 包装器（E2E 和 `world:reset` 也走同一入口）；包装器在缺少或格式不合规的临时值时于容器创建前失败。直接运行 `docker compose` 不属于受支持入口，不能提供此 fail-closed 保证。

Docker Desktop 的本地 environment-backed secret provider 在 `read_only` 服务上无法创建秘密挂载，因此 Agent Core 保留无持久卷的可写根目录作为明确兼容性例外；它仍运行非 root、丢弃全部 capability、禁止提权、仅连内部 `control/data` 网络。升级 Compose/引擎后必须重新验证并恢复只读根。

PowerShell 使用 `New-Object byte[] 32` 和 `RandomNumberGenerator.Fill` 生成字节数组；将结果仅存于当前进程环境，命令结束后执行 `Remove-Item Env:POSTGRES_PASSWORD`。不要在命令行中粘贴或 `echo` 密钥。E2E 会在子进程环境中生成 32 字节临时值；已有持久卷的 `world:reset` 必须继承并校验当前会话值以保持数据库认证连续性，无持久卷时才自动生成，错误输出会脱敏。

## 未接线与未来密钥

以下名称在 M0 只定义边界，不得为了“方便测试”接入真实值：Gateway service token、Console token、LLM API key、LangSmith。M0 使用无外部 LLM 调用的确定性测试路径；未来接线时必须通过同样的文件/Secret 管理边界，并补充契约、审计和轮换验收。

## 允许名单与网络边界

- 运行时镜像、Paper 下载地址和依赖索引必须使用已审核的允许名单；镜像引用必须带完整 digest。
- `game`、`control`、`data` 网络保持 `internal: true`；只有 Paper 游戏端口通过 loopback 入口代理发布。
- CI 不注入任何 LLM、追踪或云服务凭据，也不允许把开发者本机环境变量复制到 job 日志。
- `offline-mode` 只允许在固定测试世界的受控 Paper 配置中使用；它不是身份认证替代品，内测账号仍受白名单限制。

## 扫描、轮换与审计

提交前运行 `npm run check:secrets`。扫描器拒绝私钥、常见令牌和非占位符的密码/Token/API key 赋值；报告只包含文件、行号和规则，不回显内容。无效 UTF-8 或替换字符会 fail-closed，不会跳过文件。`npm run check:secrets` 还会运行自测，确保扫描器不会被变量名或占位符绕过。

本地 `npm run audit:dependencies` 默认只执行离线 lockfile 完整性和来源允许名单检查，不上传依赖图。CI 才设置 `AUDIT_ONLINE=1` 并执行 `npm audit --omit=dev --audit-level=critical --json`；发现任意 CRITICAL 漏洞时流水线失败。

M0 的 `POSTGRES_PASSWORD` 每次全新 Compose/E2E 会话轮换；对已有持久卷的 `world:reset` 为保持数据库认证连续性而复用当前会话值。停止环境并删除卷后不得复用旧值。若怀疑泄露，立即执行以下应急步骤：

1. 停止受影响的 project，撤销并轮换所有相关密钥；不要把疑似值复制到工单或聊天。
2. 检查 Git 历史、镜像层、Compose 输出和结构化日志，确认没有原文；保留扫描器结果和时间戳作为审计证据。
3. 用全新临时值重新启动，并运行 `npm run check`、Compose E2E 和固定世界 E2E。
4. 若发生 CRITICAL 依赖漏洞，暂停发布，运行 `npm run audit:dependencies`，升级并重新锁定依赖后再恢复流水线。

## 保留与访问

PostgreSQL 审计记录按产品数据保留策略保存；密钥值零保留。开发日志必须使用关联 ID、哈希或长度字段，禁止消息原文、Authorization 值和 Secret 内容。只读控制台不得提供密钥管理或写入接口。任何新增 Secret 都需要在需求、设计、运维文档和 CI 门禁中登记后才能合入。
