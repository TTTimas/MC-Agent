# M0 Compose baseline

The M0 stack is a private, single-host development baseline. Only the Paper game
port is published, and it binds to loopback by default. Paper itself remains on
the internal `game` network; a non-root, read-only `paper-ingress` TCP proxy owns
the loopback binding. This keeps Paper from making direct runtime Internet
connections while preserving local tester access.

## Start and stop

For the canonical gameplay fixture, its semantic hash, and the world-only reset
boundary, see [M0 fixed test world](fixed-world.md).

```sh
POSTGRES_PASSWORD="$(openssl rand -hex 32)" npm run compose -- --file infra/compose/compose.yaml up --build --wait
npm run compose -- --file infra/compose/compose.yaml down --volumes --remove-orphans
```

启动命令中的环境赋值只在该子进程内存在，生成值不会出现在 shell 历史或输出中；`compose` 包装器在
缺少临时高熵 `POSTGRES_PASSWORD` 时 fail-closed，停止命令不读取
Secret。Windows PowerShell 请用 `RandomNumberGenerator.Fill` 生成 32 字节值，设置
`$env:POSTGRES_PASSWORD` 后执行启动命令，并在 `finally` 中用
`Remove-Item Env:POSTGRES_PASSWORD` 清除它。自动化 E2E 会在子进程环境中完成同样的注入。

`npm run test:compose:e2e` creates a unique project, builds the locked images,
waits for every health check, verifies the Mineflayer spawn/readiness path,
checks host bindings and exact network membership, inspects Docker's
`Internal=true` setting for the `game`, `control`, and `data` networks, and
removes only that project's containers, networks, and volumes in a `finally`
block. Primary test failures and teardown failures are aggregated so cleanup
problems cannot be hidden by an earlier assertion.

The accepted Minecraft EULA is tracked in `infra/paper/eula.txt`. Paper data,
database data, logs, downloaded JARs, environment files, keys, and world
outputs are excluded from Git and the Docker build context.

## Immutable inputs

| Component | Tag | Index digest | linux/amd64 manifest |
| --- | --- | --- | --- |
| Node | `22.12.0-bookworm-slim` | `sha256:35531c52ce27b6575d69755c73e65d4468dba93a25644eed56dc12879cae9213` | `sha256:cc993f948cbd77c7cdfa0a9cc5b05e9ec9554c6ecf8cf98b90a2012156a4b998` |
| Python | `3.11.2-slim-bullseye` | `sha256:2f749ef90f54fd4b3c77cde78eec23ab5b8199d9ac84e4ced6ae523ef223ef7b` | `sha256:9ad4ffc502779e5508f7ac1eccab4a22786b80bd53d721d735f6de0840b245a1` |
| uv | `0.11.32` | `sha256:df4cae8f3a96d175e2e5f992e597550000edbe78fdc2594d5cd8de1a217f504c` | `sha256:0d127b3a7049b879a6e18a79c7f33fea59aa83c226464248f89cfb716a6b96f5` |
| Eclipse Temurin | `21-jre-jammy` | `sha256:d63bd8d9b171999cbed8576f2c76e874dd4856791a358536e5c4d407e77edc13` | `sha256:468586c92d39f8cbad76574623db3fe001625ed4d895431c3ff7bd2ec9ce7ae3` |
| PostgreSQL | `17.5-alpine3.22` | `sha256:6567bca8d7bc8c82c5922425a0baee57be8402df92bae5eacad5f01ae9544daa` | `sha256:ec68817297c5984a00c85c9e3bbd88079d0217284f1a3f0525603a6f9b883916` |
| Redis | `7.4.5-alpine3.21` | `sha256:bb186d083732f669da90be8b0f975a37812b15e913465bb14d845db72a4e3e08` | `sha256:0302cccee2b2043e61b497c8f4075467c5f7ba27a9f38be7e092634f2734baed` |
| Paper | `1.21.4-227` | JAR SHA-256 `3b7e16b9fc70365075ed08618e9686794137769d2538f3071c70a502472112cc` | 51,435,825 bytes |

## Controlled update

For a controlled update, query the upstream official manifest, record the tag,
multi-platform index digest, and target-platform child digest, then update this
table and the Dockerfile or Compose reference in the same reviewed change.
Paper updates must query the official v3 build API with a descriptive
`User-Agent`, select an explicit stable build, and verify the downloaded JAR
against the API-provided SHA-256 before any runtime smoke tests are accepted.
