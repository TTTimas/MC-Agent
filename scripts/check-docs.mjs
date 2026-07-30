import { spawnSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const forbiddenLanguage = /\b(?:TBD|TODO|FIXME)\b|\u5f85\u5b9a|\u89c6\u60c5\u800c\u5b9a|\u5c3d\u91cf|\u9002\u5f53/iu;

function trackedMarkdownFiles() {
  const result = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'docs/**/*.md', 'docs/*.md'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error('cannot enumerate tracked Markdown files');
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

function localLinks(markdown) {
  const links = [];
  const expression = /!?\[[^\]\r\n]*\]\(([^)\r\n]*)\)/g;
  for (const match of markdown.matchAll(expression)) {
    const target = match[1].trim().replace(/^<|>$/g, '');
    if (!target) {
      links.push({ empty: true, target });
    } else if (!/^(?:https?:|mailto:|#)/i.test(target)) {
      links.push({ empty: false, target: target.split('#', 1)[0] });
    }
  }
  return links;
}

async function main() {
  const errors = [];
  const files = trackedMarkdownFiles();
  for (const relativePath of files) {
    const absolutePath = path.join(repositoryRoot, relativePath);
    const markdown = await readFile(absolutePath, 'utf8');
    const lines = markdown.split(/\r?\n/);
    const firstContent = lines.find((line) => line.trim() !== '');
    if (!firstContent?.startsWith('# ')) {
      errors.push(`${relativePath}:1 must start with one H1 title`);
    }
    if (lines.filter((line) => /^# /.test(line)).length !== 1) {
      errors.push(`${relativePath}: must contain exactly one H1 title`);
    }
    for (let index = 0; index < lines.length; index += 1) {
      if (forbiddenLanguage.test(lines[index])) {
        errors.push(`${relativePath}:${index + 1} contains forbidden unresolved language`);
      }
    }
    let mermaidFenceOpen = false;
    let mermaidHasContent = false;
    for (const line of lines) {
      if (/^```mermaid\s*$/i.test(line.trim())) {
        if (mermaidFenceOpen) errors.push(`${relativePath}: nested Mermaid fence`);
        mermaidFenceOpen = true;
        mermaidHasContent = false;
      } else if (mermaidFenceOpen && /^```\s*$/.test(line.trim())) {
        if (!mermaidHasContent) errors.push(`${relativePath}: empty Mermaid block`);
        mermaidFenceOpen = false;
      } else if (mermaidFenceOpen && line.trim() !== '') {
        mermaidHasContent = true;
      }
    }
    if (mermaidFenceOpen) errors.push(`${relativePath}: unclosed Mermaid fence`);
    for (let index = 0; index < lines.length - 1; index += 1) {
      if (!/^\s*\|/.test(lines[index])) continue;
      const headerColumns = lines[index].split('|').length - 2;
      const separator = lines[index + 1];
      if (headerColumns > 0 && /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(separator)) {
        const separatorColumns = separator.split('|').length - 2;
        if (headerColumns !== separatorColumns) {
          errors.push(`${relativePath}:${index + 2} table column count does not match header`);
        }
      }
    }
    for (const link of localLinks(markdown)) {
      if (link.empty) {
        errors.push(`${relativePath}: contains an empty Markdown link`);
        continue;
      }
      const target = path.resolve(path.dirname(absolutePath), decodeURIComponent(link.target));
      try {
        await access(target);
      } catch {
        errors.push(`${relativePath}: broken relative link ${link.target}`);
      }
    }
  }
  if (errors.length > 0) {
    process.stderr.write(`${errors.join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`documentation check passed (${files.length} files)\n`);
}

await main();
