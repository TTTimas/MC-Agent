# Contributing

## 本地检查

从全新检出运行 `npm ci` 安装根工作区及其第三方 Node 依赖，然后运行：

```sh
npm run check
```

Python 健康占位测试仅使用标准库。生产依赖固定在 `services/agent-core/requirements.lock`；后续实现需要安装时使用 `python -m pip install -r services/agent-core/requirements.lock`，不要求 Poetry。

Python 锁由固定的 `uv==0.11.32` 生成。更新 `pyproject.toml` 的直接依赖后，从仓库根目录运行：

```sh
uv pip compile services/agent-core/pyproject.toml --universal --python-version 3.11 --generate-hashes --output-file services/agent-core/requirements.lock --index-url https://pypi.org/simple
```

提交前 `python scripts/check-python-lock.py` 必须通过；该检查会拒绝未固定版本、缺少 SHA-256、缺少传递依赖或与 `pyproject.toml` 不同步的锁文件。

## 提交规范

使用 Conventional Commits：`type(scope): summary`。允许的 `type` 为 `feat`、`fix`、`docs`、`test`、`build`、`ci`、`chore`、`refactor`。一项提交只处理一项可审查变更，并在正文写明已运行的检查。

## 分支与评审

默认分支必须在托管平台启用保护：禁止直接推送；至少一名相应 CODEOWNERS 评审；要求分支最新；要求 `npm run check` 成功；禁止绕过管理员。真实账号/团队映射由仓库管理员在平台设置中落地，不能使用本仓库的角色占位符替代。
