import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { git } from '../src/audit.ts';
import { runCli } from '../src/cli.ts';
import { integrate } from '../src/integration.ts';

const config = { version: '0.1', namespace: 'audit', application: 'component:audit/ui', defaults: { system: 'system:audit/system', owner: 'group:audit/team', lifecycle: 'production' }, include: ['src/**/*'], output: 'arch.catalog.yaml' };
const bindings = { version: '1', managed: ['component:audit/ui'], bindings: [
  { module: 'src/ports.ts', export: 'profile', member: 'get', ref: 'api:audit/customer', type: 'calls', operation: 'Get', responseType: 'Profile', selectArgument: 0 },
  { module: 'src/ports.ts', export: 'profile', member: 'search', ref: 'api:audit/customer', type: 'calls', operation: 'Search', responseType: 'Profile' },
  { module: 'src/ports.ts', export: 'other', member: 'get', ref: 'api:other/customer', type: 'calls', operation: 'Get', responseType: 'Profile' },
  { module: 'src/ports.ts', export: 'state', member: 'read', ref: 'resource:audit/state', type: 'reads' },
] };
const original = `/**\n * @arch component ui website -- Profile screen\n * @arch calls api:audit/customer\n * @arch operation Get\n * @arch response {"type":"Profile","selectedFields":["name","tier","nested.Tier"],"usedFields":["name"]}\n */\nimport { profile as client, other, state } from './ports.ts';\nexport function show() { const response = client.get(['name','tier','nested.Tier']); return response.name; }\n`;

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'arch-audit-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'src/ui.ts');
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'arch.config.yaml'), JSON.stringify(config));
  await writeFile(join(root, 'arch.bindings.json'), JSON.stringify(bindings));
  await writeFile(join(root, 'src/ports.ts'), 'const result = { name: "demo", tier: 1, nested: { Tier: 2 } }; export const profile = { get(_fields: string[]) { return result; }, search() { return result; } }; export const other = { get() { return result; } }; export const state = { read() { return 1; } };');
  await writeFile(file, original);
  await git(root, ['init', '-q']);
  const cli = async (...args) => {
    let out = '', error = '';
    const code = await runCli([...args, '--root', root], { stdout: text => { out += text; }, stderr: text => { error += text; } });
    return { code, out, error, report: out.startsWith('{') ? JSON.parse(out) : undefined };
  };
  assert.equal((await cli('extract')).code, 0);
  const commit = async message => {
    await git(root, ['add', '.']);
    await git(root, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', 'commit', '-qm', message]);
    return (await git(root, ['rev-parse', 'HEAD'])).trim();
  };
  const base = await commit('Baseline');
  return { root, file, base, cli, commit };
}

for (const [name, body, expected] of [
  ['use selected field', 'return response.name + response.tier;', ['missing-used-field']],
  ['second operation', 'return response.name + client.search().name;', ['missing-operation', 'missing-used-field']],
  ['add separate API and state read', 'return response.name + other.get().nested.Tier + state.read();', ['missing-relation', 'missing-used-field']],
  ['nested destructuring', 'const {nested: {Tier}} = response; return response.name + Tier;', ['missing-used-field']],
  ['format-only', 'return ( response.name );', []],
  ['drop last used field without dropping selection', 'return 1;', ['removed-used-field']],
]) test(`audit and maintenance: ${name}`, async context => {
  const { root, file, base, cli } = await fixture(context);
  const changed = original.replace('return response.name;', body);
  await writeFile(file, changed);
  assert.equal((await cli('check')).code, 0);
  const flags = ['--base', base, '--worktree'];
  const result = await cli('audit', ...flags, '--strict', '--json');
  assert.equal(result.code, expected.length ? 1 : 0, result.error);
  assert.deepEqual([...new Set(result.report.findings.filter(entry => entry.status === 'stale').map(entry => entry.kind))].sort(), [...expected].sort());
  const dry = await cli('maintain', ...flags);
  assert.equal(dry.report.applied, false);
  assert.equal(await readFile(file, 'utf8'), changed);
  const apply = await cli('maintain', ...flags, '--expected', base, '--apply');
  assert.equal(apply.code, 0, apply.error);
  assert.equal(apply.report.applied, Boolean(expected.length));
  assert.equal((await cli('check')).code, 0);
  assert.equal((await cli('audit', ...flags, '--strict')).code, 0);
  assert.deepEqual((await cli('maintain', ...flags)).report.planned, []);
  if (expected.length) assert.notEqual(await readFile(file, 'utf8'), changed);
  assert.match(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'), /api:audit\/customer/);
});

test('committed and worktree audit expose removal, unsupported inputs and stale revisions', async context => {
  const { root, file, base, cli, commit } = await fixture(context);
  await writeFile(file, original.replace('const response = client.get([\'name\',\'tier\',\'nested.Tier\']); return response.name;', 'return 1;'));
  await git(root, ['add', 'src/ui.ts']);
  await writeFile(join(root, 'src/foreign.py'), 'print(1)');
  const work = await cli('audit', '--base', base, '--worktree');
  assert.equal(work.code, 0, work.error);
  assert.ok(work.report.findings.some(entry => entry.kind === 'possibly-removed-dependency'));
  assert.ok(work.report.findings.some(entry => entry.status === 'unsupported'));
  const head = await commit('Remove call');
  const bound = await cli('audit', '--base', base, '--head', head, '--strict');
  assert.equal(bound.code, 1, bound.error);
  assert.equal(bound.report.head, head);
  assert.equal((await cli('audit', '--base', '0'.repeat(40), '--worktree')).code, 2);
  await writeFile(file, original.replace('return response.name;', 'return response[lookup()];'));
  const ambiguity = await cli('audit', '--base', base, '--worktree');
  assert.ok(ambiguity.report.findings.some(entry => entry.kind === 'incomplete-response'));
});

test('refused application preserves unmanaged files and restores source after a catalog write failure', async context => {
  const { root, file, base, cli } = await fixture(context);
  const changed = original.replace('return response.name;', 'return response.name + response.tier;');
  await writeFile(file, changed);
  const args = ['maintain', '--base', base, '--worktree', '--expected', base, '--apply'];
  await writeFile(join(root, '.arch-maintenance.lock'), 'Concurrent run');
  assert.equal((await cli(...args)).code, 2);
  assert.equal(await readFile(file, 'utf8'), changed);
  await rm(join(root, '.arch-maintenance.lock'));
  await writeFile(join(root, 'arch.catalog.yaml'), '# Manual catalog');
  assert.match((await cli(...args)).error, /hand-written/);
  assert.equal(await readFile(file, 'utf8'), changed);
  assert.equal(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'), '# Manual catalog');
});

test('retains a dependency when one of two calls is removed and follows a stable ref after rename', async context => {
  const { root, file, cli, commit } = await fixture(context);
  const twoCalls = original.replace('return response.name;', 'client.get([\'name\',\'tier\',\'nested.Tier\']); return response.name;');
  await writeFile(file, twoCalls);
  const base = await commit('Two calls');
  await writeFile(file, original);
  const checked = await cli('audit', '--base', base, '--worktree', '--strict');
  assert.equal(checked.code, 0, checked.error);
  assert.ok(!checked.report.findings.some(finding => finding.kind === 'possibly-removed-dependency'));
  await git(root, ['mv', 'src/ui.ts', 'src/renamed.ts']);
  const moved = await cli('audit', '--base', base, '--worktree', '--strict');
  assert.equal(moved.code, 0, moved.error);
  assert.ok(moved.report.findings.some(entry => entry.path === 'src/renamed.ts' && entry.ref === 'component:audit/ui'));
  const head = await commit('Same ref, new path');
  const shallow = await mkdtemp(join(tmpdir(), 'arch-shallow-'));
  context.after(() => rm(shallow, { recursive: true, force: true }));
  await git(shallow, ['clone', '--depth', '1', pathToFileURL(root).href, '.']);
  let diagnostic = '';
  const code = await runCli(['audit', '--root', shallow, '--base', base, '--head', head], { stdout() {}, stderr: text => { diagnostic += text; } });
  assert.equal(code, 2);
  assert.match(diagnostic, /shallow history/);
});

test('integration previews, installs idempotently and removes only its own additions', async context => {
  const root = await mkdtemp(join(tmpdir(), 'arch-integration-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const agents = join(root, 'AGENTS.md');
  await writeFile(agents, '# Existing rules');
  assert.equal((await integrate(root, 'preview')).files.length, 4);
  assert.equal(await readFile(agents, 'utf8'), '# Existing rules');
  assert.equal((await integrate(root, 'install')).files.length, 4);
  assert.equal((await integrate(root, 'install')).files.length, 0);
  assert.match(await readFile(join(root, '.agents/skills/architecture-catalog/SKILL.md'), 'utf8'), /^---\nname: architecture-catalog/);
  await integrate(root, 'remove');
  assert.equal(await readFile(agents, 'utf8'), '# Existing rules');
  await assert.rejects(readFile(join(root, '.arch/MAINTENANCE.md')), { code: 'ENOENT' });
  assert.equal((await integrate(root, 'install')).files.length, 4);
});