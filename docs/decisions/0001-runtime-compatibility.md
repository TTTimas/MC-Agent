# ADR 0001: M0 runtime compatibility evidence and provisional pins

Status: accepted for the M0 runtime and gameplay baseline.

Date: 2026-07-26

## Decision

The repository pins Mineflayer `4.37.1`, mineflayer-pathfinder `2.4.5`, React and React DOM `19.1.1`, Vite `7.0.6`, and TypeScript `7.0.2` as exact npm dependencies. The Vite package metadata declares Node `^20.19.0 || >=22.12.0`; therefore the repository runtime is Node `22.12.0` (and every Node engine range starts at `22.12.0`). This supersedes the former `22.11.0` pin, which is not compatible with Vite `7.0.6`.

Minecraft target `1.21.4` is a project target. The exact-package README evidence below declares a Mineflayer support range that contains `1.21.4`. The Compose E2E proves that the locked Gateway reaches Mineflayer's `spawn` event against the locked Paper server. The fixed-world E2E additionally proves allowlisted chat delivery, bounded Pathfinder movement to the canonical coordinate, `minecraft:logs` tag resolution, semantic mutation detection, and reset recovery.

## Candidate compatibility matrix

| Role | Minecraft version state | Paper version state | Mineflayer version state | Evidence state | Decision | Known limitation |
| --- | --- | --- | --- | --- | --- | --- |
| Locked baseline | `1.21.4` | `1.21.4` build `227` | `4.37.1` | The exact package declares Minecraft `1.8` through `1.21.11`; the official Paper v3 API returns build `227` as stable, its JAR checksum is locked below; Compose E2E reaches Mineflayer `spawn`; fixed-world E2E verifies chat, pathfinding, block tags, mutation and reset. | **Locked** | Evidence applies to the versioned M0 fixture and locked dependency set; any upgrade requires both E2E suites. |
| Rollback candidate | `1.21.4` | No Paper build selected (do not deploy) | `4.37.1` | The Mineflayer package identity and declared support range remain fixed; no Paper artifact is asserted. | **Rollback candidate** | This safely prevents an unverified server deployment but does not provide Minecraft integration. |
| Not adopted | Dynamic latest (not pinned) | Dynamic latest (not pinned) | `4.37.1` | A changing "latest" response is not immutable compatibility evidence. | **Not adopted** | A future download could silently select a different protocol or server build. |

`.tool-versions` records `paper 1.21.4-227`. The rollback candidate deliberately selects no Paper build rather than inventing an archival build number.

## Primary-source evidence and repeatable queries

| Fact | Primary source | Repeatable command | Result in this review |
| --- | --- | --- | --- |
| Mineflayer `4.37.1` exists and declares Node `>=22` | [npm registry metadata](https://registry.npmjs.org/mineflayer/4.37.1) | `npm view mineflayer@4.37.1 version engines repository.url --json --registry=https://registry.npmjs.org` | Verified: version `4.37.1`, Node `>=22`. |
| Mineflayer `4.37.1` package identity and its declared Minecraft range | [npm registry metadata](https://registry.npmjs.org/mineflayer/4.37.1) | Run the exact-archive procedure below. | The installed lock records `sha512-kchZCJb1znzz8ZhE0+gLQ3e2t/9xUsqUy/IM/sGfceINxi3h6KXKY9luaUEa59vnD/x0OKwYdERY4sscm0ErNQ==`. Its package documentation declares `1.8` through `1.21.11`; registry-archive revalidation remains required before changing the candidate status. |
| Pathfinder `2.4.5` exists | [npm registry metadata](https://registry.npmjs.org/mineflayer-pathfinder/2.4.5) | `npm view mineflayer-pathfinder@2.4.5 version peerDependencies repository.url --json --registry=https://registry.npmjs.org` | Verified: version `2.4.5`. |
| React and React DOM `19.1.1` exist | [React npm metadata](https://registry.npmjs.org/react/19.1.1), [React DOM npm metadata](https://registry.npmjs.org/react-dom/19.1.1) | `npm view react@19.1.1 version repository.url --json --registry=https://registry.npmjs.org` and `npm view react-dom@19.1.1 version peerDependencies repository.url --json --registry=https://registry.npmjs.org` | Verified. React DOM declares peer React `^19.1.1`. |
| Vite `7.0.6` Node requirement | [npm registry metadata](https://registry.npmjs.org/vite/7.0.6) | `npm view vite@7.0.6 version engines repository.url --json --registry=https://registry.npmjs.org` | Verified: Node `^20.19.0 || >=22.12.0`. |
| TypeScript `7.0.2` exists | [npm registry metadata](https://registry.npmjs.org/typescript/7.0.2) | `npm view typescript@7.0.2 version repository.url --json --registry=https://registry.npmjs.org` | Verified. |
| Paper build `227` is stable for `1.21.4` | [Paper v3 builds API](https://fill.papermc.io/v3/projects/paper/versions/1.21.4/builds) | `curl -fsSL -H 'User-Agent: mc-agent-m0/0.1 (local-development)' https://fill.papermc.io/v3/projects/paper/versions/1.21.4/builds` | Verified: build `227`, channel `STABLE`, JAR size `51435825`, SHA-256 `3b7e16b9fc70365075ed08618e9686794137769d2538f3071c70a502472112cc`. |

### Exact Mineflayer package procedure

Do not use the moving `master` README as compatibility evidence. The following POSIX-shell procedure verifies the exact npm package archive before reading its documentation. It uses the official registry's `dist.integrity` SRI value, so a tag is unnecessary and no unverified repository tag is assumed.

```sh
set -eu

archive_dir=""
cleanup() {
  expected_prefix="${TMPDIR:-/tmp}/mc-agent-mineflayer."
  case "$archive_dir" in
    "$expected_prefix"*) rm -rf -- "$archive_dir" ;;
    *) printf 'refusing to clean unexpected path: %s\n' "$archive_dir" >&2; return 1 ;;
  esac
}

archive_dir="$(mktemp -d "${TMPDIR:-/tmp}/mc-agent-mineflayer.XXXXXX")"
trap cleanup EXIT HUP INT TERM
expected="$(npm view mineflayer@4.37.1 dist.integrity --registry=https://registry.npmjs.org)"
npm view mineflayer@4.37.1 dist.integrity dist.tarball --registry=https://registry.npmjs.org
npm pack mineflayer@4.37.1 --pack-destination "$archive_dir" --registry=https://registry.npmjs.org
archive="$archive_dir/mineflayer-4.37.1.tgz"
actual="$(node -e "const { createHash } = require('node:crypto'); const { readFileSync } = require('node:fs'); process.stdout.write('sha512-' + createHash('sha512').update(readFileSync(process.argv[1])).digest('base64'))" "$archive")"
test "$actual" = "$expected"
readme_path="$archive_dir/README.md"
target_version="1.21.4"
found=0
for readme in package/README.md package/docs/README.md; do
  if tar -tzf "$archive" "$readme" >/dev/null 2>&1; then
    tar -xOf "$archive" "$readme" > "$readme_path"
    node - "$readme_path" "$target_version" <<'NODE'
const { readFileSync } = require('node:fs');

const [readmePath, targetVersion] = process.argv.slice(2);
const readme = readFileSync(readmePath, 'utf8');
const declaration = readme.match(/^[ \t]*(?:[*+-][ \t]+)?Supports Minecraft (\d+(?:\.\d+)*) to (\d+(?:\.\d+)*)(?=[ \t]|$)/m);

if (!declaration) {
  console.error('Mineflayer README does not declare a supported Minecraft range');
  process.exit(1);
}

const parseVersion = (version) => {
  const segments = version.split('.').map(Number);
  if (segments.some((segment) => !Number.isSafeInteger(segment) || segment < 0)) {
    throw new Error(`Invalid Minecraft version: ${version}`);
  }
  return segments;
};

const compareVersions = (left, right) => {
  const width = Math.max(left.length, right.length);
  for (let index = 0; index < width; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
};

const minimum = parseVersion(declaration[1]);
const maximum = parseVersion(declaration[2]);
const target = parseVersion(targetVersion);

if (compareVersions(minimum, maximum) > 0 || compareVersions(target, minimum) < 0 || compareVersions(target, maximum) > 0) {
  console.error(`Minecraft ${targetVersion} is outside the declared Mineflayer range ${declaration[1]} to ${declaration[2]}`);
  process.exit(1);
}
NODE
    found=1
    break
  fi
done
test "$found" -eq 1
```

The procedure fails immediately when npm metadata, archive download, integrity comparison, README extraction, range declaration parsing, or target-range validation fails. It removes only the validated, `mktemp`-created directory through the exit trap. The exact npm package README declares `Supports Minecraft 1.8 to 1.21.11`; the numeric validator confirms that `1.21.4` lies within that declared range. This proves only the upstream package's stated range. It does not replace Paper or fixed-world runtime smoke testing.

The Paper confirmation procedure queries the official v3 API with the required identifying `User-Agent`, selects build `227` only because it is returned as stable, downloads the API-provided object URL, and checks the JAR against the recorded SHA-256 during the container build. If the API stops returning it or the digest differs, retain the rollback candidate and update this ADR and `.tool-versions` through a reviewed change rather than silently selecting the latest build.

## Runtime smoke status

The Compose baseline establishes:

1. Paper starts from the SHA-verified build without runtime Internet egress.
2. The allowlisted `MC_Agent` Mineflayer client reaches `spawn`; Gateway readiness remains unhealthy until that event.
3. Gateway, Agent Core, PostgreSQL, and Redis expose no host ports; the Paper TCP proxy binds only to loopback.

The fixed-world baseline additionally establishes:

1. Allowlisted player chat reaches the Gateway as username, UTF-8 SHA-256, and Unicode length metadata; the raw message is not logged.
2. Pathfinder can reach the fixed coordinate and the smoke independently verifies the final block-node radius instead of trusting promise resolution alone.
3. The fixed world resolves the `minecraft:logs` block tag as expected.
4. Removing the canonical log changes the semantic SHA-256, and a scoped `paper_data` reset restores the expected hash `f3d63d655a1edf69f4aa0df40f37318d87b51007f6e1fb4c0da10d7ec29c1b73`.

No claim about a current Paper "latest" release or untested gameplay outside the versioned fixture is made. Re-run `npm run test:compose:e2e` and `npm run test:world:e2e` after any runtime, image, datapack, pathfinding, or fixed-world change. Operational details are recorded in [the fixed-world runbook](../operations/fixed-world.md).
