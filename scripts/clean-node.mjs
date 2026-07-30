import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectories = [
  'packages/contracts/dist',
  'services/gateway/dist',
  'apps/console/dist',
  'apps/console/test-dist',
];

for (const outputDirectory of outputDirectories) {
  const target = path.resolve(repositoryRoot, outputDirectory);
  const relative = path.relative(repositoryRoot, target);

  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Refusing to clean path outside the repository: ${target}`);
  }

  await rm(target, { recursive: true, force: true });
}

console.log(`cleaned ${outputDirectories.length} Node build outputs`);
