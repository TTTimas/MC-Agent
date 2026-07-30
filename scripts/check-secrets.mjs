import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const privateKeyPattern = new RegExp(
  ['-----BEGIN ', '(?:(?:RSA|EC|OPENSSH) )?PRIVATE', ' KEY-----'].join(''),
);
const highSignalPatterns = [
  { id: 'private-key', expression: privateKeyPattern },
  { id: 'aws-access-key', expression: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'github-token', expression: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{20,255})\b/ },
  { id: 'slack-token', expression: /\bxox[baprs]-[A-Za-z0-9-]{20,255}\b/ },
  { id: 'openai-token', expression: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,255}\b/ },
];
const assignmentPattern =
  /^\s*["']?([A-Za-z0-9_.-]*(?:(?:^|[_.-])password|(?:^|[_.-])token|(?:^|[_.-])secret|(?:^|[_.-])api[_-]?key|(?:^|[_.-])private[_-]?key)[A-Za-z0-9_.-]*)["']?\s*[:=]\s*(.+?)\s*$/i;
const sourceAssignmentPattern =
  /^\s*(?:(?:export\s+)?(?:const|let|var)|final|val|ENV)\s+([A-Za-z0-9_.-]*(?:(?:^|[_.-])password|(?:^|[_.-])token|(?:^|[_.-])secret|(?:^|[_.-])api[_-]?key|(?:^|[_.-])private[_-]?key)[A-Za-z0-9_.-]*)\s*[:=]\s*(['"])(.*?)\2\s*[,;]?\s*$/i;

function shouldScanAssignments(fileName) {
  return !/\.(?:[cm]?[jt]s|tsx?|py|go|rs|java|cs|rb|php)$/i.test(fileName);
}

function isSafeAssignedValue(key, rawValue) {
  if (/_file$/i.test(key)) return true;
  const value = rawValue.replace(/[;,]\s*$/, '').trim();
  const unquoted = value.replace(/^['"]|['"]$/g, '');
  if (
    value === ''
    || /^(?:null|none|true|false)$/i.test(value)
    || /^<[^>\r\n]+>$/.test(value)
    || /^\$\{[^}\r\n]+\}$/.test(value)
    || /^\$[A-Za-z_(]/.test(value)
    || /^(?:process\.env|os\.getenv)\b/.test(value)
    || /^(?:must-not-cross-contract|unit-credential|runtime-credential|self-test-credential|fixture-credential)$/i.test(unquoted)
    || /(?:openssl\s+rand\s+-hex\s+32|RandomNumberGenerator\.Fill|generated-at-runtime)/i.test(unquoted)
  ) {
    return true;
  }
  return /^(?:<[^>]+>|\$\{[^}]+\}|generated-at-runtime)$/i.test(unquoted);
}

export function scanText(fileName, content) {
  const findings = [];
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    for (const pattern of highSignalPatterns) {
      pattern.expression.lastIndex = 0;
      if (pattern.expression.test(line)) {
        findings.push({ file: fileName, line: index + 1, rule: pattern.id });
      }
    }
    const assignment = shouldScanAssignments(fileName)
      ? line.match(assignmentPattern)
      : line.match(sourceAssignmentPattern);
    if (assignment) {
      const assignedValue = shouldScanAssignments(fileName) ? assignment[2] : assignment[3];
      if (!isSafeAssignedValue(assignment[1], assignedValue)) {
        findings.push({ file: fileName, line: index + 1, rule: 'assignment-secret' });
      }
    }
  }
  return findings;
}

function repositoryCandidates() {
  const result = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: repositoryRoot, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`git ls-files failed with status ${result.status}`);
  }
  return result.stdout.split('\0').filter(Boolean).map((entry) => path.join(repositoryRoot, entry));
}

function parsePaths(arguments_) {
  if (arguments_.length === 0) return repositoryCandidates();
  if (arguments_[0] !== '--paths' || arguments_.length < 2) {
    throw new Error('usage: node scripts/check-secrets.mjs [--paths <file> ...]');
  }
  return arguments_.slice(1).map((entry) => path.resolve(repositoryRoot, entry));
}

function displayPath(filePath) {
  const relative = path.relative(repositoryRoot, filePath);
  return relative.startsWith('..') ? path.basename(filePath) : relative.replaceAll('\\', '/');
}

function main() {
  const findings = [];
  for (const filePath of parsePaths(process.argv.slice(2))) {
    let content;
    try {
      content = readFileSync(filePath, 'utf8');
    } catch (error) {
      if (error?.code === 'EISDIR') continue;
      throw error;
    }
    if (content.includes('\uFFFD')) {
      findings.push({ file: displayPath(filePath), line: 1, rule: 'invalid-utf8' });
      continue;
    }
    findings.push(...scanText(displayPath(filePath), content));
  }
  if (findings.length > 0) {
    for (const finding of findings) {
      process.stderr.write(`${finding.file}:${finding.line} [${finding.rule}] potential secret\n`);
    }
    process.exitCode = 1;
    return;
  }
  process.stdout.write('secret scan passed\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`secret scan failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
