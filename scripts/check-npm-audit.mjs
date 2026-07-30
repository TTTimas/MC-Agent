import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function fixedCriticalVulnerabilities(report) {
  return Object.entries(report.vulnerabilities ?? {})
    .filter(([, vulnerability]) =>
      vulnerability.severity === 'critical' && vulnerability.fixAvailable !== false)
    .map(([name]) => name)
    .sort();
}

const npmExecutable = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function offlineLockPolicy() {
  const lockPath = path.join(repositoryRoot, 'package-lock.json');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  if (lock.lockfileVersion !== 3) throw new Error('package-lock.json must use lockfileVersion 3');
  const packages = Object.entries(lock.packages ?? {});
  if (packages.length === 0) throw new Error('package-lock.json contains no packages');
  const violations = [];
  for (const [packagePath, metadata] of packages) {
    if (packagePath === '') continue;
    if (metadata.link === true) continue;
    if (metadata.resolved && !/^https:\/\/(?:registry\.npmjs\.org|npm\.jsdelivr\.net)\//.test(metadata.resolved)) {
      violations.push(`${packagePath}: unapproved resolved URL`);
    }
    if (metadata.resolved && !metadata.integrity) {
      violations.push(`${packagePath}: resolved package is missing integrity`);
    }
    if (metadata.version && !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/.test(metadata.version)) {
      violations.push(`${packagePath}: non-semver package version`);
    }
  }
  if (violations.length > 0) throw new Error(`offline dependency policy failed:\n${violations.join('\n')}`);
  process.stdout.write(`offline dependency policy passed (${packages.length - 1} locked packages)\n`);
}

function onlineAudit() {
  const result = spawnSync(
    npmExecutable,
    ['audit', '--omit=dev', '--audit-level=critical', '--json'],
    { cwd: repositoryRoot, encoding: 'utf8', shell: false },
  );
  if (result.error) throw result.error;
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error('dependency audit did not return valid JSON');
  }
  if (report.error) throw new Error('dependency audit failed before producing a vulnerability report');
  if (result.status !== 0 && !report.metadata) throw new Error('dependency audit exited before producing metadata');
  const blockers = fixedCriticalVulnerabilities(report);
  const totals = report.metadata?.vulnerabilities ?? {};
  process.stdout.write(
    `dependency audit report: critical=${totals.critical ?? 0}, high=${totals.high ?? 0}, total=${totals.total ?? 0}\n`,
  );
  if ((totals.critical ?? 0) > 0) {
    throw new Error(`CRITICAL vulnerabilities require remediation: ${blockers.join(', ') || 'unfixed or unclassified findings'}`);
  }
}

try {
  if (process.env.AUDIT_ONLINE === '1') onlineAudit();
  else offlineLockPolicy();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
