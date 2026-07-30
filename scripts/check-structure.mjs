import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'services/gateway',
  'services/agent-core',
  'apps/console',
  'packages/contracts',
  'infra/compose',
  'infra/paper',
  'tests/contract',
  'tests/integration',
  'tests/e2e',
  'docs/decisions',
  'CODEOWNERS',
  'CONTRIBUTING.md',
  '.tool-versions',
];

await Promise.all(required.map((entry) => access(path.join(root, entry))));
console.log(`structure check passed (${required.length} required paths)`);
