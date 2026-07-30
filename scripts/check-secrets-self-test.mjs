import assert from 'node:assert/strict';

import { scanText } from './check-secrets.mjs';

const credential = ['self', '-test-', 'credential-', '1eaf81d72d19'].join('');
const findings = scanText('fixture.env', `POSTGRES_PASSWORD=${credential}\n`);
assert.deepEqual(
  findings.map(({ file, line, rule }) => ({ file, line, rule })),
  [{ file: 'fixture.env', line: 1, rule: 'assignment-secret' }],
);
assert.equal(
  JSON.stringify(findings).includes(credential),
  false,
  'scanner findings must not retain secret material',
);

const safe = [
  'POSTGRES_PASSWORD=<generated-at-runtime>',
  'POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password',
  `sha256:${'b'.repeat(64)}`,
  'schema property: access_token',
].join('\n');
assert.deepEqual(scanText('safe.txt', safe), []);
assert.deepEqual(
  scanText('fixture.mjs', "const OPENAI_API_KEY = 'plain-text-credential';\n"),
  [{ file: 'fixture.mjs', line: 1, rule: 'assignment-secret' }],
);
assert.deepEqual(scanText('safe.mjs', "const OPENAI_API_KEY = '<generated-at-runtime>';\n"), []);

process.stdout.write('secret scanner self-test passed\n');
