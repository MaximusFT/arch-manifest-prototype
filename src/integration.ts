import { lstat, mkdir, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readArtifactFile } from './files.ts';

const skill = '.agents/skills/architecture-catalog/SKILL.md';
const guide = '.arch/MAINTENANCE.md';
const receipt = '.arch/integration-v1.json';
const marker = '<!-- architecture-catalog-toolkit:start -->';
const end = '<!-- architecture-catalog-toolkit:end -->';
const rule = `${marker}\nFor business-boundary changes, follow \`${skill}\` and \`${guide}\`. Run the local audit before finishing. Do not infer runtime traffic or publish results externally.\n${end}\n`;

export async function integrate(root: string, mode: 'preview' | 'install' | 'remove') {
  const rootPath = await realpath(root);
  const safe = async (file: string) => {
    let current = dirname(file);
    while (current !== rootPath) {
      const details = await lstat(current).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (details && (!details.isDirectory() || details.isSymbolicLink())) throw new Error('Integration path must not traverse symlinks');
      current = dirname(current);
    }
  };
  const read = async (path: string) => {
    await safe(path);
    return readArtifactFile(path, 'JSON').catch(error => { if ('code' in error && error.code === 'ENOENT') return undefined; throw error; });
  };
  const templates = await Promise.all([skill, guide].map(path => readFile(new URL(`../${path === skill ? path : 'docs/manifest/MAINTENANCE.md'}`, import.meta.url), 'utf8')));
  const agents = resolve(rootPath, 'AGENTS.md');
  const current = await read(agents);
  const suffix = current?.endsWith(rule);
  if (current?.includes(marker) && !suffix) throw new Error('Existing integration block was edited; review manually');
  const candidates = [skill, guide].map((file, index) => ({ file, template: templates[index] }));
  const rawReceipt = await read(resolve(rootPath, receipt));
  const ownership = rawReceipt ? JSON.parse(rawReceipt) as { version: string; files: string[]; padding: string; hadAgents: boolean } : undefined;
  if (rawReceipt !== undefined && (!ownership || ownership.version !== '1' || !Array.isArray(ownership.files) || ownership.files.some(file => ![skill, guide].includes(file)) || !['', '\n', '\n\n'].includes(ownership.padding) || typeof ownership.hadAgents !== 'boolean')) throw new Error('Invalid integration receipt');
  if (Boolean(suffix) !== Boolean(ownership)) throw new Error('Integration receipt and AGENTS block disagree; review manually');
  const planned: { path: string; old?: string; next?: string }[] = [];
  for (const { file, template } of candidates) {
    const old = await read(resolve(rootPath, file));
    if (old !== undefined && old !== template) throw new Error(`User-owned ${file}; preserve it and integrate manually`);
    if (mode === 'remove' ? old !== undefined && ownership?.files.includes(file) : old === undefined) planned.push({ path: file, old, next: mode === 'remove' ? undefined : template });
  }
  if (mode === 'remove' && suffix) {
    const old = current!;
    const prefix = old.slice(0, -rule.length);
    if (!prefix.endsWith(ownership!.padding)) throw new Error('Existing integration boundary was edited');
    const next = ownership!.padding.length ? prefix.slice(0, -ownership!.padding.length) : prefix;
    planned.push({ path: 'AGENTS.md', old, next: next || ownership!.hadAgents ? next : undefined }, { path: receipt, old: rawReceipt });
  } else if (mode !== 'remove' && !suffix) {
    const padding = current === undefined ? '' : current.endsWith('\n') ? '\n' : '\n\n';
    const files = planned.map(entry => entry.path);
    planned.push({ path: 'AGENTS.md', old: current, next: `${current ?? ''}${padding}${rule}` }, { path: receipt, next: `${JSON.stringify({ version: '1', files, padding, hadAgents: current !== undefined })}\n` });
  }
  if (mode !== 'preview' && planned.length) {
    const lock = resolve(rootPath, '.arch-integration.lock');
    const handle = await open(lock, 'wx', 0o600);
    try {
      const replace = async ({ path, old, next }: typeof planned[number]) => {
        const file = resolve(rootPath, path);
        if (await read(file) !== old) throw new Error(`Concurrent edit: ${path}`);
        if (next === undefined) { await unlink(file); return; }
        await mkdir(dirname(file), { recursive: true });
        if (old === undefined) {
          const created = await open(file, 'wx', 0o600);
          try { await created.writeFile(next); } finally { await created.close(); }
          return;
        }
        const temp = `${file}.${randomUUID()}.tmp`;
        const written = await open(temp, 'wx', (await lstat(file)).mode & 0o777);
        try {
          try { await written.writeFile(next); } finally { await written.close(); }
          if (await read(file) !== old) throw new Error(`Concurrent edit: ${path}`);
          await rename(temp, file);
        } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
      };
      const applied = [];
      try {
        for (const entry of planned) { await replace(entry); applied.push(entry); }
      } catch (error) {
        for (const entry of applied.reverse()) await replace({ path: entry.path, old: entry.next, next: entry.old });
        throw error;
      }
    } finally { await handle.close(); await unlink(lock); }
  }
  return { version: '1', mode, files: planned.map(({ path, old, next }) => ({ path, action: next === undefined ? 'remove' : old === undefined ? 'create' : 'update' })) };
}