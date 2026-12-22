import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { git } from '../src/audit.ts';
import { runCli } from '../src/cli.ts';
import { integrate } from '../src/integration.ts';
import { parseCatalogYaml } from '../src/yaml.ts';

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
  await writeFile(join(root, 'src/ports.ts'), 'const result = { name: "demo", tier: 1, nested: { Tier: 2 }, items: [{ id: "sample" }], metrics: { length: 1 } }; export const profile = { get(_fields: string[]) { return result; }, search() { return result; } }; export const other = { get() { return result; } }; export const state = { read() { return 1; } };');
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
  ['M-01 string methods and optional chaining', 'return response.name?.trim().toUpperCase();', []],
  ['drop last used field without dropping selection', 'return 1;', ['removed-used-field']],
]) test(`audit and maintenance: ${name}`, async context => {
  const { root, file, base, cli } = await fixture(context);
  const changed = original.replace('return response.name;', body);
  await writeFile(file, changed);
  assert.equal((await cli('check')).code, 0);
  const flags = ['--base', base, '--worktree'];
  const result = await cli('audit', ...flags, '--strict', '--json');
  assert.equal(result.code, expected.length ? 1 : 0, result.error || JSON.stringify(result.report?.findings));
  assert.deepEqual([...new Set(result.report.findings.filter(entry => entry.status === 'stale').map(entry => entry.kind))].sort(), [...expected].sort());
  const dry = await cli('maintain', ...flags);
  assert.equal(dry.report.applied, false);
  assert.equal(await readFile(file, 'utf8'), changed);
  const apply = await cli('maintain', ...flags, '--expected', base, '--apply', '--plan', dry.report.planId);
  assert.equal(apply.code, 0, apply.error);
  assert.equal(apply.report.applied, Boolean(expected.length));
  assert.equal((await cli('check')).code, 0);
  assert.equal((await cli('audit', ...flags, '--strict')).code, 0);
  assert.deepEqual((await cli('maintain', ...flags)).report.planned, []);
  if (expected.length) assert.notEqual(await readFile(file, 'utf8'), changed);
  assert.match(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'), /api:audit\/customer/);
});

test('M-01 records a typed array element field and preserves the declared selection', async context => {
  const { root, file, base, cli } = await fixture(context);
  await writeFile(file, original.replace('return response.name;', 'return response.items.map(item => item.id);').replace("'nested.Tier']);", "'nested.Tier','items[].id']);"));
  const flags = ['--base', base, '--worktree'];
  const report = await cli('audit', ...flags, '--strict');
  assert.equal(report.code, 1, report.error);
  assert.deepEqual(report.report.findings.filter(entry => entry.kind === 'missing-used-field').map(entry => entry.field), ['items[].id']);
  const preview = await cli('maintain', ...flags);
  const result = await cli('maintain', ...flags, '--apply', '--expected', base, '--plan', preview.report.planId);
  assert.equal(result.code, 0, result.error);
  const [entity] = await parseCatalogYaml(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'));
  const response = entity.spec.architecture.interactions[0].operations[0].response;
  assert.deepEqual(response.usedFields, ['items[].id']);
  assert.ok(response.selectedFields.includes('nested.Tier'));
  assert.deepEqual((await cli('maintain', ...flags)).report.outputs, []);
});

test('F1 preserves contract paths across transparent expressions and typed length access', async context => {
  const { root, file, base, cli } = await fixture(context);
  const text = original.replace('return response.name;', 'const alias = response; return response.name.length + (response.nested).Tier + response.nested!.Tier + alias.items.length + response.metrics.length;');
  await writeFile(file, text);
  const args = ['--base', base, '--worktree'];
  const audited = await cli('audit', ...args, '--strict');
  assert.equal(audited.code, 1, audited.error);
  const fields = ['items', 'metrics.length', 'nested.Tier'];
  assert.deepEqual(audited.report.findings.filter(entry => entry.kind === 'missing-used-field').map(entry => entry.field).sort(), fields);
  const plan = await cli('maintain', ...args);
  const applied = await cli('maintain', ...args, '--apply', '--expected', base, '--plan', plan.report.planId);
  assert.equal(applied.code, 0, applied.error);
  const [entity] = await parseCatalogYaml(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'));
  assert.deepEqual(entity.spec.architecture.interactions[0].operations[0].response.usedFields, ['items', 'metrics.length', 'name', 'nested.Tier']);
  assert.equal((await cli('audit', ...args, '--strict')).code, 0);
  assert.deepEqual((await cli('maintain', ...args)).report.outputs, []);
});

for (const [body, expected] of [
  ['return response.items.map(item => item.id.length);', 'items[].id'],
  ['const {name: {length}} = response; return length;', 'name'],
  ['const {nested} = response; return nested.Tier;', 'nested.Tier'],
  ['const {nested: alias} = response; const copied = alias; return copied!.Tier;', 'nested.Tier'],
]) test(`S1 writes exactly ${expected} for ${body}`, async context => {
  const { root, file, cli, commit } = await fixture(context);
  const initial = original.replace('return response.name;', 'return response.tier;').replace('"usedFields":["name"]', '"usedFields":["tier"]');
  await writeFile(file, initial);
  assert.equal((await cli('extract')).code, 0);
  const base = await commit('Verified initial response usage');
  await writeFile(file, initial.replace('return response.tier;', body));
  const head = await commit('Change only the typed response read');
  const args = ['--base', base, '--worktree'];
  const committed = await cli('audit', '--base', base, '--head', head, '--strict');
  const worktree = await cli('audit', ...args, '--strict');
  assert.equal(committed.code, 1, committed.error);
  assert.equal(worktree.code, 1, worktree.error);
  const preview = await cli('maintain', ...args, '--patch', '--json');
  assert.equal(preview.report.blocked, false);
  const applied = await cli('maintain', ...args, '--apply', '--expected', head, '--plan', preview.report.planId);
  assert.equal(applied.code, 0, applied.error);
  assert.equal((await cli('check')).code, 0);
  assert.equal((await cli('audit', ...args, '--strict', '--verify-catalog')).code, 0);
  const [entity] = await parseCatalogYaml(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'));
  const response = entity.spec.architecture.interactions[0].operations[0].response;
  assert.deepEqual(response.usedFields, [expected]);
  assert.deepEqual(response.selectedFields, ['name', 'tier', 'nested.Tier']);
  assert.deepEqual((await cli('maintain', ...args)).report.outputs, []);
});

test('S1 refuses a mixed plan without changing either JSON, YAML, code or index', async context => {
  const { root, file, base, cli, commit } = await fixture(context);
  const registry = join(root, 'arch.client-sources.json');
  await writeFile(registry, JSON.stringify({ version: '1', managed: [], sources: [] }));
  const source = original.replace('return response.name;', 'const {nested: value} = response; return other.get().name + (value as any)[unknownKey];');
  await writeFile(file, source);
  const head = await commit('Safe new call and an unverified response path');
  const flags = ['--base', base, '--worktree'];
  const before = await Promise.all([file, registry, join(root, 'arch.bindings.json'), join(root, 'arch.catalog.yaml')].map(path => readFile(path)));
  const index = await git(root, ['write-tree']);
  for (const contextArgs of [['--head', head], ['--worktree']]) {
    const outcome = await cli('audit', '--base', base, ...contextArgs, '--strict');
    assert.equal(outcome.code, 1, outcome.error);
    assert.ok(outcome.report.findings.some(entry => entry.kind === 'incomplete-response' && entry.operation === 'Get' && entry.target === 'api:audit/customer'));
    assert.ok(outcome.report.findings.some(entry => entry.kind === 'missing-relation' && entry.target === 'api:other/customer'));
    assert.ok(!outcome.report.findings.some(entry => entry.kind === 'removed-used-field' && entry.target === 'api:audit/customer'));
  }
  const preview = await cli('maintain', ...flags, '--patch', '--json');
  assert.equal(preview.report.blocked, true);
  assert.equal((await cli('maintain', ...flags, '--apply', '--expected', head, '--plan', preview.report.planId)).code, 2);
  assert.equal(await git(root, ['write-tree']), index);
  assert.deepEqual(await Promise.all([file, registry, join(root, 'arch.bindings.json'), join(root, 'arch.catalog.yaml')].map(path => readFile(path))), before);
});

test('F2 refuses to assign an annotated multi-declarator statement to either sibling', async context => {
  const { root, file, base, cli } = await fixture(context);
  const args = ['--base', base, '--worktree'];
  for (const declarations of ["show = () => client.get(['name','tier','nested.Tier']).name, helper = () => other.get().name", "helper = () => other.get().name, show = () => client.get(['name','tier','nested.Tier']).name"]) {
    const text = original.replace(/export function show.*\n/, `export const ${declarations};\n`);
    await writeFile(file, text);
    const before = await readFile(join(root, 'arch.catalog.yaml'));
    const audited = await cli('audit', ...args, '--strict');
    assert.equal(audited.code, 1, audited.error);
    assert.equal(audited.report.findings.filter(entry => /owns this call/.test(entry.reason) && !entry.ref).length, 2);
    const plan = await cli('maintain', ...args);
    assert.equal(plan.report.blocked, true);
    assert.equal((await cli('maintain', ...args, '--apply', '--expected', base, '--plan', plan.report.planId)).code, 2);
    assert.equal(await readFile(file, 'utf8'), text);
    assert.deepEqual(await readFile(join(root, 'arch.catalog.yaml')), before);
  }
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
  const opts = ['maintain', '--base', base, '--worktree'];
  const dry = await cli(...opts);
  const args = [...opts, '--expected', base, '--apply', '--plan', dry.report.planId];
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

test('M-03 committed audit ignores local config, map and catalog; committed coverage loss is visible', async context => {
  const { root, file, base, cli, commit } = await fixture(context);
  await writeFile(file, original.replace('return response.name;', 'return response.tier;'));
  const head = await commit('Changed code only');
  const args = ['audit', '--base', base, '--head', head, '--strict'];
  const first = await cli(...args);
  assert.equal(first.code, 1, first.error);
  assert.ok(first.report.findings.some(item => item.field === 'tier' && item.status === 'stale'));
  await writeFile(join(root, 'arch.config.yaml'), JSON.stringify({ ...config, exclude: ['src/ui.ts'] }));
  await writeFile(join(root, 'arch.bindings.json'), JSON.stringify({ version: '1', bindings: [] }));
  await writeFile(join(root, 'arch.catalog.yaml'), 'not a catalog');
  assert.deepEqual(await cli(...args), first);
  await writeFile(join(root, 'arch.config.yaml'), JSON.stringify({ ...config, exclude: ['src/ui.ts'], entities: [{
    apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name: 'ui', description: 'Profile screen' },
    spec: { type: 'website', owner: 'team', lifecycle: 'production' },
  }] }));
  const narrower = await commit('Exclude the source and remove the bindings');
  const checked = await cli('audit', '--base', head, '--head', narrower, '--strict', '--verify-catalog');
  assert.equal(checked.code, 1, checked.error);
  for (const kind of ['source-coverage-lost', 'binding-coverage-lost', 'catalog-freshness']) assert.ok(checked.report.findings.some(item => item.kind === kind), kind);
});

test('M-03 compares a moved application and M-02 follows a local named re-export', async context => {
  const { root, commit } = await fixture(context);
  const oldApp = join(root, 'old-app');
  const newApp = join(root, 'new-app');
  await mkdir(oldApp);
  for (const path of ['src', 'arch.bindings.json', 'arch.catalog.yaml']) await rename(join(root, path), join(oldApp, path));
  await rename(join(root, 'arch.config.yaml'), join(oldApp, 'legacy.config.yaml'));
  const base = await commit('Application in its old location');
  await rename(oldApp, newApp);
  await rename(join(newApp, 'legacy.config.yaml'), join(newApp, 'arch.config.yaml'));
  await writeFile(join(newApp, 'src/public.ts'), 'export { profile as publicProfile } from "./ports.ts";\n');
  await writeFile(join(newApp, 'src/ui.ts'), original.replace("{ profile as client, other, state } from './ports.ts'", "{ publicProfile as client } from './public.ts'").replace('return response.name;', 'return response.tier;'));
  const head = await commit('Move application and change response read');
  let out = '', error = '';
  const code = await runCli(['audit', '--root', newApp, '--base', base, '--head', head, '--base-app', 'old-app', '--base-config', 'legacy.config.yaml', '--strict'], {
    stdout: text => { out += text; }, stderr: text => { error += text; },
  });
  assert.equal(code, 1, error);
  const report = JSON.parse(out);
  assert.equal(report.coverage.baseConfigPresent, true);
  assert.ok(report.findings.some(item => item.kind === 'removed-used-field' && item.field === 'name'));
  assert.ok(report.findings.some(item => item.field === 'tier' && item.target === 'api:audit/customer'));
});

test('F3 reports each known dynamic import form but does not classify an ordinary UI import', async context => {
  const { root, file, base, cli } = await fixture(context);
  await writeFile(join(root, 'src/widget.ts'), 'export const widget = 1;\n');
  const text = original.replace('export function show', 'export async function show').replace('return response.name;', `
  const module = await import('./ports.ts');
  await import('./ports.ts').then(port => port.other.get());
  const widget = await import('./widget.ts');
  return response.name + (await import('./ports.ts')).other.get().name + module.other.get().name + widget.widget;`);
  await writeFile(file, text);
  const flags = ['--base', base, '--worktree'];
  const report = await cli('audit', ...flags, '--strict');
  assert.equal(report.code, 1, report.error);
  const expectedLines = text.split('\n').flatMap((line, index) => line.includes("import('./ports.ts')") ? [index + 1] : []);
  assert.deepEqual(report.report.findings.filter(entry => entry.kind === 'unmapped-code').map(entry => entry.line), expectedLines);
  assert.deepEqual((await cli('maintain', ...flags)).report.outputs, []);
});

test('S3 composed module paths reach the same review boundary as a literal import', async context => {
  const { root, file, base, cli } = await fixture(context);
  await writeFile(join(root, 'src/widget.ts'), 'export const widget = 1;\n');
  const text = original.replace('export function show', 'export async function show').replace('return response.name;', `
  const tail = 'ports';
  const widget = await import('./' + 'widget.ts');
  return response.name + (await import('./' + 'ports.ts')).other.get().name + (await import(\`./\${tail}.ts\`)).other.get().name + widget.widget;`);
  await writeFile(file, text);
  const flags = ['--base', base, '--worktree'];
  const audited = await cli('audit', ...flags, '--strict');
  assert.equal(audited.code, 1, audited.error);
  assert.equal(audited.report.findings.filter(entry => entry.kind === 'unmapped-code' && entry.path === 'src/ui.ts').length, 2);
  assert.equal((await cli('maintain', ...flags)).report.blocked, true);
});

for (const [style, member] of [
  ['method', 'lookup() { return { name: "x" }; }'],
  ['arrow', 'lookup: () => ({ name: "x" })'],
  ['async arrow', 'lookup: async () => ({ name: "x" })'],
  ['function expression', 'lookup: function () { return { name: "x" }; }'],
]) test(`S3 discovers the same typed operation from a ${style}`, async context => {
  const { root, file, base, cli, commit } = await fixture(context);
  await mkdir(join(root, 'api'));
  await writeFile(join(root, 'api/cat.json'), JSON.stringify({ openapi: '3.0.3', 'x-arch-ref': 'api:audit/cat', 'x-arch-clients': ['src/cat.ts'], paths: { '/entry': { get: { operationId: 'Lookup', responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Result' } } } } } } } }, components: { schemas: { Result: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' } } } } } }));
  await writeFile(join(root, 'src/cat.ts'), `export const cat = {\n/** @archEndpoint GET /entry */\n${member}\n};\n`);
  await writeFile(join(root, 'arch.client-sources.json'), JSON.stringify({ version: '1', managed: ['component:audit/ui'], sources: [] }));
  await writeFile(file, original.replace('export function show', 'import { cat } from "./cat.ts";\nexport async function show').replace('return response.name;', 'return (await cat.lookup()).name + response.name;'));
  const head = await commit('Add the adapter and exact client provenance');
  const flags = ['--base', base, '--worktree'];
  const discovered = await cli('bindings', 'plan', ...flags, '--strict');
  assert.equal(discovered.code, 1, discovered.error);
  const entry = discovered.report.bindings.find(item => item.binding?.ref === 'api:audit/cat');
  assert.deepEqual([entry.binding.operation, entry.calls[0].ref, entry.evidence.pointer], ['Lookup', 'component:audit/ui', '/paths/~1entry/get']);
  const preview = await cli('maintain', ...flags, '--patch', '--json');
  assert.equal(preview.report.blocked, false);
  assert.equal((await cli('maintain', ...flags, '--apply', '--expected', head, '--plan', preview.report.planId)).code, 0);
  const [entity] = await parseCatalogYaml(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'));
  assert.deepEqual(entity.spec.architecture.interactions.find(edge => edge.target === 'api:audit/cat').operations[0].response.usedFields, ['name']);
  assert.equal((await cli('check')).code, 0);
  assert.deepEqual((await cli('maintain', ...flags)).report.outputs, []);
  if (style === 'method') {
    await writeFile(join(root, 'src/cat.ts'), `export const cat = {\n/** @archEndpoint GET /entry */\n${member},\n/** @archEndpoint GET /unknown */\nother: makeFunction()\n};\n`);
    const mixed = await cli('maintain', ...flags, '--patch', '--json');
    assert.equal(mixed.report.blocked, true);
    assert.ok(mixed.report.findings.some(finding => finding.kind === 'binding-unsupported' && finding.path === 'src/cat.ts' && finding.line === 5));
  }
});

test('F4 reports a disappeared pre-binding candidate from the base Git tree', async context => {
  const { root, file, cli, commit } = await fixture(context);
  const registry = join(root, 'arch.client-sources.json');
  const definition = join(root, 'candidate.json');
  await writeFile(join(root, 'src/candidate.ts'), 'export const candidate = {\n/** @archEndpoint GET /entry */\nget() { return { name: "example" }; }\n};\n');
  await writeFile(definition, JSON.stringify({ openapi: '3.0.3', 'x-arch-ref': 'api:audit/candidate', paths: { '/entry': { get: { operationId: 'Get' } } } }));
  const registered = JSON.stringify({ version: '1', managed: [], sources: [{ module: 'src/candidate.ts', contract: 'candidate.json', format: 'adapter' }] });
  await writeFile(registry, registered);
  await writeFile(file, original.replace('export function show', 'import { candidate } from "./candidate.ts";\nexport function show').replace('return response.name;', 'return candidate.get().name + response.name;'));
  const base = await commit('Recognizable candidate is not yet a binding');
  await rm(registry);
  const head = await commit('Remove discovery coverage');
  const flags = ['audit', '--base', base, '--head', head, '--strict'];
  const result = await cli(...flags);
  assert.equal(result.code, 1, result.error);
  assert.ok(result.report.findings.some(entry => entry.kind === 'discovery-coverage-lost' && entry.path === 'src/candidate.ts' && entry.target === 'api:audit/candidate'));
  await writeFile(registry, registered);
  await writeFile(definition, 'invalid local contract');
  assert.deepEqual(await cli(...flags), result);
});

test('S2 CI cannot drop an unresolved or same-commit client by disabling discovery', async context => {
  const { root, file, base, cli, commit } = await fixture(context);
  const registry = join(root, 'arch.client-sources.json');
  const module = 'src/unproven.ts';
  await writeFile(join(root, module), 'export const adapter = {\n/** @archEndpoint GET /entry */\nget() { return { name: "example" }; }\n};\n');
  await writeFile(file, original.replace('export function show', 'import { adapter } from "./unproven.ts";\nexport function show').replace('return response.name;', 'return adapter.get().name + response.name;'));
  const recognized = await commit('Recognizable client without proof');
  const first = await cli('audit', '--base', base, '--head', recognized, '--strict');
  assert.equal(first.code, 1, first.error);
  assert.ok(first.report.findings.some(entry => entry.kind === 'binding-unsupported' && entry.path === module));
  await writeFile(registry, JSON.stringify({ version: '1', managed: [], sources: [], discovery: { enabled: false } }));
  const disabled = await commit('Disable discovery without changing product code');
  const ci = prior => spawnSync(process.execPath, [fileURLToPath(new URL('../examples/rollout/ci-check.mjs', import.meta.url)),
    '--cli', fileURLToPath(new URL('../src/cli.ts', import.meta.url)), '--root', root, '--base', prior, '--head', disabled, '--strict'], { encoding: 'utf8' });
  const reports = [];
  for (const prior of [recognized, base]) {
    const args = ['audit', '--base', prior, '--head', disabled, '--strict'];
    reports.push(await cli(...args));
  }
  assert.deepEqual(reports.map(result => result.code), [1, 1]);
  for (const [index, report] of reports.entries()) {
    assert.ok(report.report.findings.some(entry => entry.kind === 'discovery-disabled'));
    assert.ok(report.report.coverage.discovery.lostPaths.includes(module));
    const checked = ci([recognized, base][index]);
    assert.equal(checked.status, 1, checked.stderr);
    assert.ok(JSON.parse(checked.stdout).findings.some(entry => entry.kind === 'discovery-disabled'));
  }
  const before = await Promise.all([file, registry, join(root, 'arch.bindings.json'), join(root, 'arch.catalog.yaml')].map(path => readFile(path)));
  const index = await git(root, ['write-tree']);
  const flags = ['--base', base, '--worktree'];
  const preview = await cli('maintain', ...flags, '--patch', '--json');
  assert.equal(preview.report.blocked, true);
  assert.equal((await cli('maintain', ...flags, '--apply', '--expected', disabled, '--plan', preview.report.planId)).code, 2);
  assert.equal(await git(root, ['write-tree']), index);
  assert.deepEqual(await Promise.all([file, registry, join(root, 'arch.bindings.json'), join(root, 'arch.catalog.yaml')].map(path => readFile(path))), before);
  const pinned = await cli('audit', '--base', recognized, '--head', disabled, '--strict');
  await writeFile(registry, '{broken');
  assert.deepEqual(await cli('audit', '--base', recognized, '--head', disabled, '--strict'), pinned);
});

test('S2 compares paths even when discovery counts are unchanged', async context => {
  const { root, cli, commit } = await fixture(context);
  const registry = join(root, 'arch.client-sources.json');
  for (const area of ['first', 'second']) {
    await mkdir(join(root, 'src', area));
    await writeFile(join(root, 'src', area, 'entry.ts'), `export const area = '${area}';\n`);
  }
  const configFor = (...clientDirectories) => JSON.stringify({ version: '1', managed: [], sources: [], discovery: { clientDirectories, contractDirectories: [] } });
  await writeFile(registry, configFor('src/first', 'src/unused'));
  const base = await commit('Search the original directory');
  await writeFile(registry, configFor('src/unused', 'src/first'));
  const reordered = await commit('Change only directory order');
  assert.equal((await cli('audit', '--base', base, '--head', reordered, '--strict')).code, 0);
  await writeFile(registry, configFor('src/second', 'src/unused'));
  const head = await commit('Switch to a different directory with the same count');
  const report = await cli('audit', '--base', base, '--head', head, '--strict');
  assert.equal(report.code, 1, report.error);
  const discovery = report.report.coverage.discovery;
  assert.equal(discovery.previous.inspectedClients, discovery.inspectedClients);
  assert.deepEqual(discovery.lostPaths, ['src/first/entry.ts']);
  assert.deepEqual(discovery.current.paths.clients, ['src/second/entry.ts']);
  await writeFile(registry, configFor());
  const empty = await cli('audit', '--base', base, '--worktree', '--strict');
  assert.equal(empty.code, 1, empty.error);
  assert.equal(empty.report.coverage.discovery.enabled, true);
  assert.deepEqual(empty.report.coverage.discovery.current.paths.clients, []);
});

test('M-07 integration tolerates checkout CRLF and check distinguishes EOL from edited YAML', async context => {
  const { root, cli } = await fixture(context);
  const rules = join(root, 'AGENTS.md');
  const before = '# User rules\r\n\r\nExisting guidance';
  await writeFile(rules, before);
  await integrate(root, 'install');
  const skill = join(root, '.agents/skills/architecture-catalog/SKILL.md');
  await writeFile(skill, (await readFile(skill, 'utf8')).replace(/\r?\n/g, '\r\n'));
  assert.deepEqual((await integrate(root, 'install')).files, []);
  await integrate(root, 'remove');
  assert.equal(await readFile(rules, 'utf8'), before);
  const catalog = join(root, 'arch.catalog.yaml');
  const crlf = (await readFile(catalog, 'utf8')).replaceAll('\n', '\r\n');
  await writeFile(catalog, crlf);
  assert.equal((await cli('check')).code, 0);
  assert.match((await cli('extract')).out, /^unchanged:/);
  assert.equal(await readFile(catalog, 'utf8'), crlf);
  await writeFile(catalog, crlf.replace('Profile screen', 'Edited screen'));
  assert.equal((await cli('check')).code, 1);
});

test('M-02 namespace imports and M-05 two operations share one declared API edge', async context => {
  const { root, file, cli, commit } = await fixture(context);
  const entry = original.replace(/ \* @arch (?:calls|operation|response).*\n/g, '')
    .replace("import { profile as client, other, state }", 'import * as ports')
    .replace(/export function show.*/, 'export function show() { return 1; }');
  await writeFile(file, entry);
  await cli('extract');
  const base = await commit('No calls');
  await writeFile(file, entry.replace('return 1;', "return ports.profile.search().nested.Tier + ports.profile.get(['name']).name;"));
  const opts = ['--base', base, '--worktree'];
  const audit = await cli('audit', ...opts, '--strict');
  assert.equal(audit.code, 1, audit.error);
  assert.deepEqual(audit.report.findings.filter(item => item.kind === 'missing-relation').map(item => item.operation).sort(), ['Get', 'Search']);
  const dry = await cli('maintain', ...opts);
  const applied = await cli('maintain', ...opts, '--apply', '--expected', base, '--plan', dry.report.planId);
  assert.equal(applied.code, 0, applied.error);
  const catalog = await readFile(join(root, 'arch.catalog.yaml'), 'utf8');
  assert.equal(catalog.match(/type: calls/g)?.length, 1);
  assert.match(catalog, /name: Get/);
  assert.match(catalog, /name: Search/);
  assert.match(catalog, /usedFields:\n\s+- nested\.Tier/);
  assert.deepEqual((await cli('maintain', ...opts)).report.planned, []);
});

test('M-06 audit does not attribute a neighboring helper to the prior component', async context => {
  const { file, base, cli } = await fixture(context);
  const text = `${original}export function helper() { return client.search().name; }\n`;
  await writeFile(file, text);
  const opts = ['--base', base, '--worktree'];
  const audit = await cli('audit', ...opts, '--strict');
  assert.equal(audit.code, 1, audit.error);
  assert.ok(audit.report.findings.some(item => item.status === 'needs-review' && !item.ref && /owns this call/.test(item.reason)));
  const plan = await cli('maintain', ...opts);
  assert.deepEqual(plan.report.planned, []);
  assert.equal(await readFile(file, 'utf8'), text);
});

test('M-05 appends to an existing multiline relation before introducing the other API', async context => {
  const { root, file, cli, commit } = await fixture(context);
  const mapPath = join(root, 'arch.bindings.json');
  await writeFile(mapPath, JSON.stringify({ ...bindings, bindings: bindings.bindings.map(entry => entry.export === 'other' ? { ...entry, ref: 'api:aardvark/customer' } : entry) }));
  const multi = original.replace(/^ \* @arch response (.*)$/m, (_, data) => ` * @arch response ${JSON.stringify(JSON.parse(data), null, 2).replaceAll('\n', '\n * ')}\n * @arch end`);
  await writeFile(file, multi);
  assert.equal((await cli('extract')).code, 0);
  const base = await commit('Existing relation with a multiline response');
  await writeFile(file, multi.replace('return response.name;', 'return response.name + other.get().name + client.search().name;'));
  const flags = ['--base', base, '--worktree'];
  const preview = await cli('maintain', ...flags);
  assert.equal(preview.code, 0, preview.error);
  const result = await cli('maintain', ...flags, '--apply', '--expected', base, '--plan', preview.report.planId);
  assert.equal(result.code, 0, result.error);
  const resultText = await readFile(file, 'utf8');
  assert.match(resultText, /@arch end\n \* @arch operation Search\n[^]*@arch calls api:aardvark\/customer\n \* @arch operation Get/);
  assert.deepEqual((await cli('maintain', ...flags)).report.outputs, []);
});

test('M-08 M-09 discover two clients without a map, refuse stale plans, then write one verified application', async context => {
  const { root, file, cli, commit } = await fixture(context);
  const mapPath = join(root, 'arch.bindings.json');
  await rm(mapPath);
  const empty = '/**\n * @arch component ui website -- Profile screen\n */\nexport function show() { return 1; }\n';
  const second = join(root, 'src/list.ts');
  const emptySecond = '/**\n * @arch component list module -- Item list\n */\nexport function showList() { return 1; }\n';
  await writeFile(file, empty);
  await writeFile(second, emptySecond);
  await cli('extract');
  const base = await commit('First onboarding without bindings');
  const adapter = 'export const catalog = {\n/** @archEndpoint GET /entry */\nlookup() { return { name: "example" }; }\n};\n';
  const generated = 'declare const __request: (client: unknown, options: unknown) => { name: string };\nexport class ItemsService {\nstatic list() { return __request({}, { method: "GET", url: "/entries" }); }\n}\n';
  const contract = (ref, path, operation) => JSON.stringify({ openapi: '3.0.3', 'x-arch-ref': ref,
    paths: { [path]: { get: { operationId: operation, responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Item' } } } } } } } },
    components: { schemas: { Item: { type: 'object' } } } });
  const one = join(root, 'api-one.json');
  const firstContract = contract('api:audit/catalog', '/entry', 'List');
  await writeFile(one, firstContract);
  await writeFile(join(root, 'api-two.json'), contract('api:second/inventory', '/entries', 'List'));
  await writeFile(join(root, 'src/adapter.ts'), adapter);
  await writeFile(join(root, 'src/generated.ts'), generated);
  await writeFile(join(root, 'arch.client-sources.json'), JSON.stringify({ version: '1', managed: ['component:audit/ui', 'component:audit/list'], sources: [
    { module: 'src/adapter.ts', contract: 'api-one.json', format: 'adapter' },
    { module: 'src/generated.ts', contract: 'api-two.json', format: 'openapi-typescript-codegen' },
  ] }));
  const ui = empty.replace('export function', 'import { catalog } from "./adapter.ts";\nexport function').replace('return 1;', 'return catalog.lookup().name;');
  await writeFile(file, ui);
  await writeFile(second, emptySecond.replace('export function', 'import { ItemsService as Generated } from "./generated.ts";\nexport function').replace('return 1;', 'return Generated.list().name;'));
  const flags = ['--base', base, '--worktree'];
  const discovered = await cli('bindings', 'plan', ...flags, '--strict');
  assert.equal(discovered.code, 1, discovered.error);
  assert.deepEqual(discovered.report.bindings.map(entry => [entry.status, entry.binding.ref, entry.evidence.pointer, entry.calls[0].ref]), [
    ['new', 'api:audit/catalog', '/paths/~1entry/get', 'component:audit/ui'], ['new', 'api:second/inventory', '/paths/~1entries/get', 'component:audit/list'],
  ]);
  const noAgent = await commit('Recognizable clients added, no bindings or agent writes');
  const ci = spawnSync(process.execPath, [fileURLToPath(new URL('../examples/rollout/ci-check.mjs', import.meta.url)),
    '--cli', fileURLToPath(new URL('../src/cli.ts', import.meta.url)), '--root', root, '--base', base, '--head', noAgent, '--strict'], { encoding: 'utf8' });
  assert.equal(ci.status, 1, ci.stderr);
  assert.ok(JSON.parse(ci.stdout).findings.some(entry => entry.kind === 'binding-new' && entry.path === 'src/ui.ts'));
  await assert.rejects(readFile(mapPath), { code: 'ENOENT' });
  const preview = await cli('maintain', ...flags);
  assert.equal(preview.code, 0, preview.error);
  assert.equal(preview.report.outputs.length, 4);
  const apply = () => cli('maintain', ...flags, '--apply', '--expected', noAgent, '--plan', preview.report.planId);
  await writeFile(one, contract('api:audit/catalog', '/entry', 'Renamed'));
  assert.match((await apply()).error, /Reviewed plan/);
  await writeFile(one, firstContract);
  await writeFile(file, `${ui}// concurrent comment\n`);
  assert.match((await apply()).error, /Reviewed plan/);
  await writeFile(file, ui);
  await assert.rejects(readFile(mapPath), { code: 'ENOENT' });
  const result = await apply();
  assert.equal(result.code, 0, result.error);
  assert.equal(result.report.applied, true);
  assert.match(await readFile(file, 'utf8'), /@arch calls api:audit\/catalog/);
  assert.match(await readFile(second, 'utf8'), /@arch calls api:second\/inventory/);
  assert.equal((await cli('check')).code, 0);
  assert.deepEqual((await cli('maintain', ...flags)).report.outputs, []);
  const enabled = await commit('Bindings and declarations maintained');
  const registryPath = join(root, 'arch.client-sources.json');
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));
  const nextFlags = ['--base', enabled, '--worktree'];
  const thirdContract = join(root, 'api-third.json');
  await writeFile(thirdContract, contract('api:third/alternate', '/entry', 'List'));
  await writeFile(registryPath, JSON.stringify({ ...registry, sources: [...registry.sources, { ...registry.sources[0], contract: 'api-third.json' }] }));
  const conflict = await cli('bindings', 'plan', ...nextFlags, '--strict');
  assert.equal(conflict.code, 1, conflict.error);
  assert.deepEqual(conflict.report.bindings.filter(entry => entry.status === 'conflict').map(entry => entry.evidence.contract), ['api-one.json', 'api-third.json']);
  assert.equal((await cli('maintain', ...nextFlags)).report.blocked, true);
  await writeFile(registryPath, JSON.stringify(registry));
  assert.deepEqual((await cli('maintain', ...nextFlags)).report.outputs, []);
  const called = await readFile(file, 'utf8');
  await writeFile(file, called.replace('return catalog.lookup().name;', 'return "empty";'));
  const orphaned = await cli('maintain', ...nextFlags);
  assert.ok(orphaned.report.bindings.some(entry => entry.status === 'orphaned' && /last caller/.test(entry.question)));
  assert.equal(orphaned.report.blocked, true);
  await writeFile(file, called);
  await rename(join(root, 'src/adapter.ts'), join(root, 'src/moved.ts'));
  await writeFile(file, (await readFile(file, 'utf8')).replace('"./adapter.ts"', '"./moved.ts"'));
  await writeFile(registryPath, JSON.stringify({ ...registry, sources: [{ ...registry.sources[0], module: 'src/moved.ts' }, registry.sources[1]] }));
  const moved = await cli('maintain', ...nextFlags);
  assert.equal(moved.code, 0, moved.error);
  assert.ok(moved.report.findings.some(entry => entry.kind === 'unverified-binding' && entry.path === 'src/adapter.ts'));
  assert.equal(moved.report.blocked, true);
  await rename(join(root, 'src/moved.ts'), join(root, 'src/adapter.ts'));
  await writeFile(file, (await readFile(file, 'utf8')).replace('"./moved.ts"', '"./adapter.ts"'));
  await writeFile(registryPath, JSON.stringify(registry));
  await rm(thirdContract);
  await writeFile(one, contract('api:audit/catalog', '/entry', 'Renamed'));
  const disabled = await commit('Contract changed while maintenance is disabled');
  const report = await cli('audit', '--base', enabled, '--head', disabled, '--strict', '--verify-catalog');
  assert.equal(report.code, 1, report.error);
  assert.ok(report.report.bindings.some(entry => entry.status === 'changed' && entry.evidence.file === 'src/adapter.ts'));
});

test('F5 S3 follows one client history from empty JSON through a confirmed move and conflicts', async context => {
  const { root, file, cli, commit } = await fixture(context);
  await mkdir(join(root, 'api'));
  const registry = join(root, 'arch.client-sources.json');
  const map = join(root, 'arch.bindings.json');
  const adapter = (name, url) => `export const ${name} = {\n/** @archEndpoint GET ${url} */\nget() { return { name: "example" }; }\n};\n`;
  const contract = (name, url, module) => JSON.stringify({ openapi: '3.0.3', 'x-arch-ref': `api:audit/${name}`, 'x-arch-clients': [module],
    paths: { [url]: { get: { operationId: 'Get', responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Result' } } } } } } } },
    components: { schemas: { Result: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' } } } } } });
  const addClient = async (name, module = `src/${name}.ts`, code = adapter(name, `/${name}`)) => {
    await writeFile(join(root, module), code);
    await writeFile(join(root, `api/${name}.json`), contract(name, `/${name}`, module));
  };
  await rm(map);
  await writeFile(file, '/**\n * @arch component ui website -- Profile screen\n */\nexport function show() { return ""; }\n');
  assert.equal((await cli('extract')).code, 0);
  await commit('Clean application with no client registry or bindings');
  for (const [sequence, name] of ['first', 'second', 'third'].entries()) {
    const previous = (await git(root, ['rev-parse', 'HEAD'])).trim();
    const mapBefore = sequence ? await readFile(map) : undefined;
    const registryBefore = sequence ? await readFile(registry) : undefined;
    const method = name === 'second' ? 'list' : 'get';
    if (name === 'second') {
      await addClient(name, 'src/second.ts', `/* generated using openapi-typescript-codegen -- do not edit */\nimport { request as __request } from './request.ts';\nexport class second {\nstatic list() { return __request({}, { method: 'GET', url: '/second' }); }\n}\n`);
      await writeFile(join(root, 'src/request.ts'), 'export const request = (_config: object, _options: object) => ({ name: "example" });\n');
    } else await addClient(name);
    const text = await readFile(file, 'utf8');
    await writeFile(file, text.replace('export function show', `import { ${name} } from './${name}.ts';\nexport function show`).replace('return ', `return ${name}.${method}().name + `));
    const head = await commit(`Developer adds ${name} client and call without maintenance`);
    const actual = spawnSync(process.execPath, [fileURLToPath(new URL('../examples/rollout/ci-check.mjs', import.meta.url)),
      '--cli', fileURLToPath(new URL('../src/cli.ts', import.meta.url)), '--root', root, '--base', previous, '--head', head, '--strict'], { encoding: 'utf8' });
    assert.equal(actual.status, 1, actual.stderr);
    assert.ok(JSON.parse(actual.stdout).findings.some(entry => entry.kind === 'binding-new' && entry.path === 'src/ui.ts' && entry.target === `api:audit/${name}`), `${name}: ${actual.stdout}`);
    if (mapBefore) assert.deepEqual(await readFile(map), mapBefore); else await assert.rejects(readFile(map), { code: 'ENOENT' });
    if (registryBefore) assert.deepEqual(await readFile(registry), registryBefore); else await assert.rejects(readFile(registry), { code: 'ENOENT' });
    const flags = ['--base', previous, '--worktree'];
    if (!sequence) {
      assert.equal((await cli('maintain', ...flags)).report.blocked, true);
      await writeFile(registry, JSON.stringify({ version: '1', managed: ['component:audit/ui'], sources: [] }));
    }
    const preview = await cli('maintain', ...flags, '--patch', '--json');
    assert.equal(preview.code, 0, preview.error);
    assert.deepEqual(preview.report.outputs.map(item => item.path).sort(), ['arch.bindings.json', 'arch.catalog.yaml', 'arch.client-sources.json', 'src/ui.ts']);
    for (const { path } of preview.report.outputs) assert.ok(preview.report.patch.includes(`+++ b/after/${path}`), path);
    if (!sequence) {
      const path = join(root, 'src/first.ts');
      const originalSource = await readFile(path, 'utf8');
      await writeFile(path, `${originalSource}\n// Changed after the preview\n`);
      const stale = await cli('maintain', ...flags, '--apply', '--expected', head, '--plan', preview.report.planId);
      assert.equal(stale.code, 2);
      assert.match(stale.error, /Reviewed plan/);
      await writeFile(path, originalSource);
    }
    const applied = await cli('maintain', ...flags, '--apply', '--expected', head, '--plan', preview.report.planId);
    assert.equal(applied.code, 0, applied.error);
    assert.deepEqual((await cli('maintain', ...flags)).report.outputs, []);
    assert.equal((await cli('check')).code, 0);
    await commit(`Maintainer accepts evidenced ${name} client`);
  }
  const current = JSON.parse(await readFile(map, 'utf8'));
  assert.deepEqual(current.bindings.map(entry => entry.ref), ['api:audit/first', 'api:audit/second', 'api:audit/third']);
  assert.equal(current.managed, undefined);
  const reviewed = (await git(root, ['rev-parse', 'HEAD'])).trim();
  const originalRegistry = await readFile(registry, 'utf8');
  const firstModule = join(root, 'src/first.ts');
  const firstContract = join(root, 'api/first.json');
  const before = await readFile(firstContract, 'utf8');
  const firstCode = await readFile(firstModule, 'utf8');
  const consumerCode = await readFile(file, 'utf8');
  await writeFile(firstModule, firstCode.replace('get() { return { name: "example" }; }', 'get() { return { name: "example" }; },\n/** @archEndpoint GET /detail */\ndetail() { return { name: "example" }; }'));
  const extended = JSON.parse(before);
  extended.paths['/detail'] = { get: { ...extended.paths['/first'].get, operationId: 'Detail' } };
  await writeFile(firstContract, JSON.stringify(extended));
  await writeFile(file, consumerCode.replace('return ', 'return first.detail().name + '));
  await writeFile(registry, JSON.stringify({ ...JSON.parse(originalRegistry), managed: [] }));
  await writeFile(map, JSON.stringify({ ...current, managed: ['component:audit/ui'] }));
  const denied = await cli('maintain', '--base', reviewed, '--worktree');
  assert.equal(denied.report.blocked, true);
  assert.deepEqual(denied.report.outputs, []);
  await writeFile(registry, originalRegistry);
  await writeFile(map, JSON.stringify(current));
  const next = await cli('maintain', '--base', reviewed, '--worktree');
  assert.equal(next.report.blocked, false);
  assert.deepEqual(next.report.outputs.map(item => item.path).sort(), ['arch.bindings.json', 'arch.catalog.yaml', 'src/ui.ts']);
  await writeFile(firstModule, firstCode);
  await writeFile(file, consumerCode);
  await writeFile(map, `${JSON.stringify(current, null, 2)}\n`);
  await writeFile(firstContract, before.replace('"name":{"type":"string"}', '"anotherName":{"type":"string"}'));
  const conflicting = await cli('maintain', '--base', reviewed, '--worktree');
  assert.equal(conflicting.report.blocked, true);
  assert.ok(conflicting.report.findings.some(entry => entry.kind === 'response-contract-disagreement' && entry.field === 'name'));
  await writeFile(firstContract, before);

  const arrow = firstCode.replace('get() { return { name: "example" }; }', 'get: () => ({ name: "example" })');
  await writeFile(firstModule, arrow);
  const arrowHead = await commit('Use an arrow for the existing verified route');
  assert.equal((await cli('audit', '--base', reviewed, '--head', arrowHead, '--strict')).code, 0);
  assert.deepEqual((await cli('maintain', '--base', reviewed, '--worktree')).report.outputs, []);

  const movedPath = 'src/relocated.ts';
  await rename(firstModule, join(root, movedPath));
  await writeFile(file, consumerCode.replace('./first.ts', './relocated.ts'));
  await writeFile(firstContract, before.replace('src/first.ts', movedPath));
  const moved = await commit('Relocate without changing the route');
  const movedFlags = ['--base', arrowHead, '--worktree'];
  const review = await cli('maintain', ...movedFlags, '--patch', '--json');
  assert.equal(review.report.blocked, true);
  assert.ok(review.report.findings.some(entry => entry.kind === 'discovery-coverage-lost' && entry.target === 'api:audit/first'));
  assert.equal((await cli('maintain', ...movedFlags, '--apply', '--expected', moved, '--plan', review.report.planId)).code, 2);
  const authorizedRegistry = originalRegistry.replace('src/first.ts', movedPath);
  await writeFile(registry, authorizedRegistry);
  await writeFile(map, JSON.stringify({ ...current, bindings: current.bindings.map(entry => entry.module === 'src/first.ts' ? { ...entry, module: movedPath } : entry) }));
  const accepted = await commit('Owner confirms the relocation of the same contract');
  assert.equal((await cli('audit', '--base', accepted, '--head', accepted, '--strict', '--verify-catalog')).code, 0);
  assert.deepEqual((await cli('maintain', '--base', accepted, '--worktree')).report.outputs, []);

  const competing = join(root, 'api/competing.json');
  await writeFile(competing, before.replace('src/first.ts', movedPath).replace('api:audit/first', 'api:audit/competing'));
  const disputed = await commit('Two providers claim the same route and operation');
  const disputedFlags = ['--base', accepted, '--worktree'];
  const dispute = await cli('maintain', ...disputedFlags, '--patch', '--json');
  assert.equal(dispute.report.blocked, true);
  assert.deepEqual(dispute.report.bindings.filter(entry => entry.status === 'conflict').map(entry => entry.binding.ref).sort(), ['api:audit/competing', 'api:audit/first']);
  assert.equal((await cli('maintain', ...disputedFlags, '--apply', '--expected', disputed, '--plan', dispute.report.planId)).code, 2);
  await rm(competing);
  const restored = await commit('Owner confirms the original provider');
  assert.equal((await cli('audit', '--base', disputed, '--head', restored, '--strict')).code, 0);
  assert.deepEqual((await cli('maintain', '--base', restored, '--worktree')).report.outputs, []);

  await rm(registry);
  const revoked = await commit('Registry was removed');
  const removed = await cli('audit', '--base', restored, '--head', revoked, '--strict');
  assert.equal(removed.code, 1, removed.error);
  assert.ok(removed.report.findings.some(entry => entry.kind === 'discovery-authorization-lost'));
  await writeFile(registry, authorizedRegistry);
  const reauthorized = await commit('Owner restores scoped write approval');
  await writeFile(file, (await readFile(file, 'utf8')).replace('third.get().name + ', '').replace(/^import \{ third \}.*\n/m, ''));
  const last = await commit('Remove the last third-client caller');
  const unused = await cli('maintain', '--base', reauthorized, '--worktree', '--patch', '--json');
  assert.equal(unused.report.blocked, true);
  assert.ok(unused.report.bindings.some(entry => entry.status === 'orphaned' && entry.binding.ref === 'api:audit/third'));
  assert.equal((await cli('maintain', '--base', reauthorized, '--worktree', '--apply', '--expected', last, '--plan', unused.report.planId)).code, 2);
});

test('F6 previews exact text without changing bytes and reuses the same reviewed plan', async context => {
  const { root, file, base, cli } = await fixture(context);
  const modified = original.replace('return response.name;', 'return response.tier;').replaceAll('\n', '\r\n');
  await writeFile(file, modified);
  const args = ['--base', base, '--worktree'];
  const summary = await cli('maintain', ...args);
  assert.equal(summary.report.patch, undefined);
  const preview = await cli('maintain', ...args, '--patch', '--json');
  assert.equal(preview.code, 0, preview.error);
  assert.equal(preview.report.planId, summary.report.planId);
  assert.match(preview.report.patch, /^diff --git a\/before\/arch\.catalog\.yaml/);
  assert.match(preview.report.patch, /^\+.*@arch response.*"usedFields":\["tier"\]\}\r$/m);
  assert.equal(await readFile(file, 'utf8'), modified);
  const check = spawnSync('git', ['-C', root, 'apply', '-p2', '--check', '--'], { input: preview.report.patch, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  const applied = await cli('maintain', ...args, '--apply', '--expected', base, '--plan', preview.report.planId);
  assert.equal(applied.code, 0, applied.error);
  const reverse = spawnSync('git', ['-C', root, 'apply', '-p2', '--reverse', '--check', '--'], { input: preview.report.patch, encoding: 'utf8' });
  assert.equal(reverse.status, 0, reverse.stderr);
  assert.deepEqual((await cli('maintain', ...args, '--patch', '--json')).report.outputs, []);
});

test('S4a patch preserves CRLF and missing final newline under Git autocrlf', async context => {
  const { root, file, base, cli } = await fixture(context);
  const text = original.replace('return response.name;', 'return response.tier;').trimEnd().replaceAll('\n', '\r\n');
  await writeFile(file, text);
  const flags = ['--base', base, '--worktree'];
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'maintain', '--root', root, ...flags, '--patch', '--json'],
    { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'true' } });
  assert.equal(result.status, 0, result.stderr);
  const preview = JSON.parse(result.stdout);
  assert.match(preview.patch, /^\+.*@arch response.*"usedFields":\["tier"\]\}\r$/m);
  assert.match(preview.patch, /\\ No newline at end of file/);
  const check = direction => spawnSync('git', ['-C', root, '-c', 'core.autocrlf=false', 'apply', '-p2', '--check', ...direction, '--'], { input: preview.patch, encoding: 'utf8' });
  const forward = check([]);
  assert.equal(forward.status, 0, forward.stderr);
  assert.equal((await cli('maintain', ...flags, '--apply', '--expected', base, '--plan', preview.planId)).code, 0);
  const after = await readFile(file, 'utf8');
  assert.equal(after, text.replace('"usedFields":["name"]', '"usedFields":["tier"]'));
  const reverse = check(['--reverse']);
  assert.equal(reverse.status, 0, reverse.stderr);
});

test('M-11 modifies a multiline response while preserving CRLF and adjacent declarations', async context => {
  const { file, cli, commit } = await fixture(context);
  const multi = original.replace(/^ \* @arch response (.*)$/m, (_, data) => ` * @arch response ${JSON.stringify(JSON.parse(data), null, 2).replaceAll('\n', '\n * ')}\n * @arch end`);
  await writeFile(file, multi);
  assert.equal((await cli('extract')).code, 0);
  const base = await commit('Multiline response');
  const text = multi.replace('return response.name;', 'return response.tier;').replaceAll('\n', '\r\n');
  await writeFile(file, text);
  const flags = ['--base', base, '--worktree'];
  const preview = await cli('maintain', ...flags);
  assert.equal(preview.code, 0, preview.error);
  const applied = await cli('maintain', ...flags, '--apply', '--expected', base, '--plan', preview.report.planId);
  assert.equal(applied.code, 0, applied.error);
  const after = await readFile(file, 'utf8');
  assert.match(after, /@arch response \{\r\n/);
  assert.match(after, /"usedFields": \[\r\n \*     "tier"/);
  assert.match(after, /@arch end\r\n \*\//);
  assert.equal(after.replaceAll('\r\n', '').includes('\n'), false);
});