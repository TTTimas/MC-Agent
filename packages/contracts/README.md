# Contracts

`@mc-agent/contracts` is the single source of truth for the v1 wire contract.

- `schemas/v1/` contains the seven Draft 2020-12 canonical JSON Schemas and
  shared definitions.
- `openapi/` contains the OpenAPI 3.1 documents for Gateway and Agent Core.
  Their payload schemas use external references to `schemas/v1/`.
- `examples/v1/valid/` contains one canonical payload per public type.
- `examples/v1/invalid/` contains negative fixtures and a manifest describing
  the expected rejection category.
- `generated/typescript/` and `generated/python/` are generated with
  `quicktype@23.2.6`; both include runtime JSON converters.

All npm dependencies are exact-version pinned. Python runtime validation uses
`jsonschema==4.25.1`, locked with `uv==0.11.32` in the Agent Core lock file.

## Commands

```text
npm run generate --workspace=@mc-agent/contracts
npm run generate:check --workspace=@mc-agent/contracts
npm run test:contracts
npm run check --workspace=@mc-agent/contracts
```

`generate:check` regenerates all 14 type artifacts in a temporary directory and
fails if a checked-in source differs. Tests validate both positive and negative
fixtures with Ajv 2020 and Python jsonschema, exercise generated round trips in
both runtimes, compare their canonical JSON, resolve every OpenAPI reference,
and enforce the command expiry cross-field rule.
