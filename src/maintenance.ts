import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { RepoConfig } from './catalog.ts';
import { audit, checksum, git, revision } from './audit.ts';
import { extractCatalog, extractRepository } from './extract.ts';
import { canonicalLines } from './files.ts';
import { encodeCatalogYaml, GENERATED_MARKER } from './yaml.ts';
import { inspect, transact, type Write } from './maintenance-transaction.ts';

type Options = { base: string; bindings?: string; expected?: string; apply?: boolean; plan?: string; patch?: boolean };

async function previewPatch(writes: Write[]) {
  if (!writes.length) return '';
  const directory = await mkdtemp(join(tmpdir(), 'arch-patch-'));
  try {
    for (const side of ['before', 'after'] as const) {
      await mkdir(join(directory, side), { mode: 0o700 });
      for (const write of writes) {
        const text = write[side];
        if (text === undefined) continue;
        const path = join(directory, side, write.path);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path, text, { flag: 'wx', mode: 0o600 | (write.mode & 0o100) });
      }
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
    const isolatedConfig = join(directory, 'gitconfig');
    await writeFile(isolatedConfig, '', { flag: 'wx', mode: 0o600 });
    const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', 'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-renames', '--color=never', '--text', '--', 'before', 'after'],
      { cwd: directory, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 20000, env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: isolatedConfig, GIT_ATTR_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: dirname(directory) } });
    if (result.error || result.status !== 1) throw new Error('Could not render the maintenance patch');
    return result.stdout;
  } finally { await rm(directory, { recursive: true, force: true }); }
}

export async function maintain(root: string, config: RepoConfig, configPath: string, options: Options) {
  const parameters = { ...options, worktree: true, config: configPath };
  const plan = await audit(root, config, parameters);
  const sources = new Map(plan.sources);
  const writes: Write[] = [];
  const grouped = new Map<string, typeof plan.edits>();
  for (const edit of plan.edits) {
    const entries = grouped.get(edit.path) ?? [];
    entries.push(edit);
    grouped.set(edit.path, entries);
  }
  for (const [path, edits] of grouped) {
    const before = sources.get(path)!;
    const { text, mode } = await inspect(root, path);
    if (text !== before || edits.some(edit => checksum(before) !== edit.digest)) throw new Error(`Input changed while planning: ${path}`);
    const lines = before.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) ?? [];
    for (const edit of [...edits].sort((left, right) => right.line - left.line)) {
      const current = lines.slice(edit.line - 1, edit.line - 1 + (edit.count ?? 1));
      const ending = /\r\n$|[\r\n]$/.exec(current.at(-1) ?? '')?.[0] ?? '';
      if (current.map(line => line.replace(/\r\n$|[\r\n]$/g, '')).join('\n') !== edit.before) throw new Error(`Managed line changed: ${path}:${edit.line}`);
      lines.splice(edit.line - 1, edit.count ?? 1, edit.after.replaceAll('\n', ending || (before.includes('\r\n') ? '\r\n' : '\n')) + ending);
    }
    const after = lines.join('');
    sources.set(path, after);
    if (after !== before) writes.push({ path, before, after, mode });
  }
  for (const change of [plan.registryWrite, plan.bindingWrite]) if (change) {
    const { path, before, after } = change;
    const { text, mode } = await inspect(root, path);
    if (text !== before) throw new Error(`Client evidence changed while planning: ${path}`);
    writes.push({ path, before, after: before?.includes('\r\n') ? after.replaceAll('\n', '\r\n') : after, mode });
  }
  if (writes.length) {
    const output = plan.config.output;
    if (writes.some(write => write.path === output) || /(?:^|\/)(?:catalog-info|arch\.config)\.ya?ml$/i.test(output)) throw new Error('Refusing to overwrite an input or hand-written catalog');
    const { text: before, mode } = await inspect(root, output);
    plan.inputs.set(output, before);
    if (before !== undefined && canonicalLines(before).split('\n', 1)[0] !== GENERATED_MARKER) throw new Error('Refusing to overwrite a hand-written catalog');
    const after = await encodeCatalogYaml(await extractCatalog([...sources].map(([path, text]) => ({ path, text })), plan.config, configPath));
    if (before === undefined || canonicalLines(before) !== after) writes.push({ path: output, before, after: before?.includes('\r\n') ? after.replaceAll('\n', '\r\n') : after, mode });
  }
  const fingerprint = (text: string | undefined) => text === undefined ? null : checksum(text);
  const inputs = [...plan.inputs].sort(([left], [right]) => left.localeCompare(right, 'en')).map(([path, text]) => ({ path, sha256: fingerprint(text) }));
  const outputs = writes.map(({ path, before, after, mode }) => ({ path, before: fingerprint(before), after: fingerprint(after), mode }));
  const planId = checksum(JSON.stringify([plan.report.base, plan.report.head, inputs, outputs]));
  const blocked = plan.report.findings.some(finding => finding.status === 'needs-review' || finding.status === 'unsupported');
  const summary = { ...plan.report, planId, inputs, outputs, planned: plan.edits.map(({ path, line }) => ({ path, line })), blocked, applied: false,
    ...(options.patch ? { patch: await previewPatch(writes) } : {}) };
  if (!options.apply) return summary;
  const expected = await revision(root, options.expected ?? '');
  if (expected !== plan.report.head) throw new Error('HEAD does not match --expected');
  if (options.plan !== planId) throw new Error('Reviewed plan does not match current inputs. Preview again and pass --plan <planId>.');
  if (blocked) throw new Error('Review ambiguous findings before applying');
  if (!writes.length) return summary;
  const overrides = new Map(writes.map(write => [write.path, write.after]));
  const prospective = await audit(root, config, { ...parameters, overrides, verifyCatalog: true });
  if (prospective.report.findings.some(finding => finding.status !== 'matched')) throw new Error('Previewed changes leave unresolved findings; no files written');
  const assertHead = async () => {
    if ((await git(root, ['rev-parse', 'HEAD'])).trim() !== expected) throw new Error('HEAD changed; preview the new revision');
  };
  await assertHead();
  for (const [path, before] of plan.inputs) if ((await inspect(root, path)).text !== before) throw new Error(`Input changed since preview: ${path}`);
  let findings = prospective.report.findings;
  await transact(root, writes, async () => {
    await assertHead();
    for (const [path, before] of plan.inputs) if ((await inspect(root, path)).text !== (overrides.get(path) ?? before)) throw new Error(`Input changed during application: ${path}`);
    const generated = await encodeCatalogYaml(await extractRepository(root, plan.config, configPath));
    const destination = (await inspect(root, plan.config.output)).text;
    if (destination === undefined || canonicalLines(destination) !== generated) throw new Error('Application catalog check failed');
    const verified = await audit(root, config, { ...parameters, verifyCatalog: true });
    findings = verified.report.findings;
    if (findings.some(finding => finding.status !== 'matched')) throw new Error('Post-application strict audit failed');
  }, assertHead);
  return { ...summary, applied: true, findings };
}