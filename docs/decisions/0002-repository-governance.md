# ADR 0002：Monorepo 与协作基线

状态：接受  
日期：2026-07-26

采用 npm workspaces 管理 Node/TypeScript Gateway、React/Vite Console 和共享契约包；Python Agent Core 保持独立 `pyproject.toml` 与精确 requirements 锁定文件。根目录 `npm run check` 是本地与未来 CI 的唯一检查入口，覆盖目录规则、Node 占位测试/静态质量和 Python 编译/单元测试。

分支保护由托管平台强制，规则见 `CONTRIBUTING.md`。CODEOWNERS 的角色账号仅为责任占位，管理员必须替换/映射为真实团队，才可作为合并门禁。
