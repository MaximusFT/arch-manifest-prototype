import { randomUUID } from 'node:crypto';
import { link, lstat, open, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { checksum } from './audit.ts';
import { maxArtifactBytes, readArtifactBytes } from './files.ts';
import { safeBindingPath } from './bindings.ts';

const lockName = '.arch-maintenance.lock';
const journalName = '.arch-maintenance-journal.json';
export type Write = { path: string; before: string | undefined; after: string; mode: number };
type Recovery = { path: string; before?: string; after: string; mode: number };

async function location(root: string, path: string) {
  if (!safeBindingPath(path)) throw new Error(`Unsafe maintenance path: ${path}`);
  const file = resolve(root, path);
  const parent = dirname(file);
  if (await realpath(parent) !== parent) throw new Error(`Maintenance path traverses a symlink: ${path}`);
  return file;
}

export async function inspect(root: string, path: string) {
  const file = await location(root, path);
  try {
    const bytes = await readArtifactBytes(file, 'JSON');
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes)) throw new Error(`Maintenance requires UTF-8 input: ${path}`);
    const mode = (await lstat(file)).mode & 0o777;
    return { text, mode };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { text: undefined, mode: 0o600 };
    throw error;
  }
}

async function replace(root: string, path: string, before: string | undefined, after: string | undefined, mode: number) {
  const file = await location(root, path);
  const check = async () => {
    const current = await inspect(root, path);
    if (current.text !== before || (before !== undefined && process.platform !== 'win32' && current.mode !== mode)) throw new Error(`Concurrent edit: ${path}`);
  };
  await check();
  if (after === undefined) { if (before !== undefined) await unlink(file); return; }
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temp, 'wx', mode);
  try {
    try { await handle.writeFile(after); await handle.chmod(mode); await handle.sync(); } finally { await handle.close(); }
    await check();
    if (before === undefined) await link(temp, file);
    else await rename(temp, file);
  } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

async function rollback(root: string, entries: Recovery[]) {
  const conflicts: string[] = [];
  for (const entry of [...entries].reverse()) {
    try {
      const { text, mode } = await inspect(root, entry.path);
      if (text === entry.before) continue;
      if (text === undefined || checksum(text) !== entry.after || (process.platform !== 'win32' && mode !== entry.mode)) { conflicts.push(entry.path); continue; }
      await replace(root, entry.path, text, entry.before, entry.mode);
    } catch { conflicts.push(entry.path); }
  }
  if (conflicts.length) throw new Error(`Recovery preserved concurrent files: ${conflicts.join(', ')}. Compare with the local recovery journal before retrying maintain recover.`);
}

export async function transact(root: string, writes: Write[], verify: () => Promise<void>, afterReplace?: (index: number) => void | Promise<void>) {
  const lock = await open(resolve(root, lockName), 'wx', 0o600);
  let journalWritten = false;
  try {
    await lock.writeFile(`${process.pid}\n`);
    await lock.sync();
    const journal = writes.map(({ path, before, after, mode }) => ({ path, before, after: checksum(after), mode }));
    const backup = JSON.stringify({ version: '1', entries: journal });
    if (Buffer.byteLength(backup) > maxArtifactBytes) throw new Error('Maintenance recovery journal would exceed 16 MiB');
    await replace(root, journalName, undefined, backup, 0o600);
    journalWritten = true;
    const applied: Recovery[] = [];
    try {
      for (const [index, edit] of writes.entries()) {
        await replace(root, edit.path, edit.before, edit.after, edit.mode);
        applied.push(journal[index]);
        await afterReplace?.(index);
      }
      await verify();
    } catch (failure) {
      await rollback(root, applied);
      await unlink(resolve(root, journalName));
      journalWritten = false;
      throw failure;
    }
    await unlink(resolve(root, journalName));
    journalWritten = false;
  } finally {
    await lock.close();
    if (!journalWritten) await unlink(resolve(root, lockName));
  }
}

export async function recoverMaintenance(root: string) {
  const journal = (await inspect(root, journalName)).text;
  const lock = (await inspect(root, lockName)).text;
  if (lock !== undefined) {
    if (!/^\d+\n$/.test(lock) || Number(lock.trim()) < 2) throw new Error('Unrecognized maintenance lock; verify the owning process before manual removal');
    try { process.kill(Number(lock.trim()), 0); throw new Error('Maintenance process is still active'); }
    catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error; }
    if ((await inspect(root, lockName)).text !== lock) throw new Error('Maintenance lock changed');
    await unlink(resolve(root, lockName));
  }
  if (!journal) return { recovered: false };
  const handle = await open(resolve(root, lockName), 'wx', 0o600);
  try {
    await handle.writeFile(`${process.pid}\n`);
    if ((await inspect(root, journalName)).text !== journal) throw new Error('Recovery journal changed');
    const value = JSON.parse(journal) as { version: string; entries: Recovery[] };
    if (value.version !== '1' || !Array.isArray(value.entries) || value.entries.length > 10000 || new Set(value.entries.map(entry => entry.path)).size !== value.entries.length ||
        value.entries.some(entry => !safeBindingPath(entry.path) || !/\.(?:[cm]?[tj]sx?|ya?ml|json)$/.test(entry.path) || [journalName, lockName].includes(entry.path) || !/^[a-f0-9]{64}$/.test(entry.after) ||
          (entry.before !== undefined && typeof entry.before !== 'string') || !Number.isInteger(entry.mode) || entry.mode < 0 || entry.mode > 0o777)) throw new Error('Invalid maintenance journal; inspect and recover manually');
    await rollback(root, value.entries);
    await unlink(resolve(root, journalName));
    return { recovered: true, files: value.entries.length };
  } finally { await handle.close(); await unlink(resolve(root, lockName)); }
}