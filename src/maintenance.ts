import { randomUUID } from 'node:crypto';
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { audit, checksum, git, revision } from './audit.ts';
import type { RepoConfig } from './catalog.ts';
import { extractFile, extractRepository } from './extract.ts';
import { readArtifactFile } from './files.ts';
import { encodeCatalogYaml, writeGeneratedCatalog } from './yaml.ts';

export async function maintain(root: string, config: RepoConfig, configPath: string, options: { base: string; bindings?: string; expected?: string; apply?: boolean }) {
  const plan = await audit(root, config, { ...options, worktree: true });
  const summary = { ...plan.report, planned: plan.edits.map(({ path, line }) => ({ path, line })), applied: false };
  if (!options.apply || !plan.edits.length) return summary;
  const expected = await revision(root, options.expected ?? '');
  if (expected !== plan.report.head) throw new Error('HEAD does not match --expected');
  const files = new Set(plan.edits.map(edit => edit.path));
  if (files.size !== 1) throw new Error('Apply requires one managed source file; review multi-file changes separately');
  if (plan.report.findings.some(finding => finding.status === 'needs-review' || finding.status === 'unsupported')) throw new Error('Review ambiguous findings before applying');
  const [path] = files;
  const file = resolve(root, path);
  const lockPath = resolve(root, '.arch-maintenance.lock');
  const lock = await open(lockPath, 'wx', 0o600);
  const replace = async (content: string, from: string, mode: number) => {
    const temp = `${file}.${randomUUID()}.tmp`;
    const handle = await open(temp, 'wx', mode & 0o777);
    try {
      try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
      if (await realpath(file) !== file || checksum(await readArtifactFile(file, 'JSON')) !== checksum(from) || (await git(root, ['rev-parse', 'HEAD'])).trim() !== expected) throw new Error('Source or HEAD changed; no write performed');
      await rename(temp, file);
    } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  };
  try {
    const details = await lstat(file);
    const previous = await readArtifactFile(file, 'JSON');
    if (plan.edits.some(edit => edit.digest !== checksum(previous))) throw new Error('Source changed since audit; no write performed');
    const separator = previous.includes('\r\n') ? '\r\n' : '\n';
    const lines = previous.split(separator);
    for (const edit of [...plan.edits].sort((left, right) => right.line - left.line)) {
      if (lines[edit.line - 1] !== edit.before) throw new Error('Managed line changed; no write performed');
      lines.splice(edit.line - 1, 1, ...edit.after.split('\n'));
    }
    const next = lines.join(separator);
    extractFile({ path, text: next }, config);
    await replace(next, previous, details.mode);
    try {
      const entities = await extractRepository(root, config, configPath);
      const verified = await audit(root, config, { ...options, worktree: true });
      if (verified.report.findings.some(finding => finding.status !== 'matched')) throw new Error('Post-edit audit is not clean');
      if (checksum(await readArtifactFile(file, 'JSON')) !== checksum(next) || (await git(root, ['rev-parse', 'HEAD'])).trim() !== expected) throw new Error('Source or HEAD changed before catalog generation');
      await writeGeneratedCatalog(resolve(root, config.output), await encodeCatalogYaml(entities));
      return { ...summary, applied: true, findings: verified.report.findings };
    } catch (error) {
      await replace(previous, next, details.mode).catch(() => { throw new Error('Concurrent change prevented safe rollback; inspect the source file'); });
      throw error;
    }
  } finally { await lock.close(); await unlink(lockPath); }
}