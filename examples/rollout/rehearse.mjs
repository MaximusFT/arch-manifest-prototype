import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import ts from 'typescript';

const execute = promisify(execFile);
const toolkit = new URL('../../', import.meta.url);
const [cli = fileURLToPath(new URL('dist/bin.js', toolkit)), requested] = process.argv.slice(2);
const root = await mkdtemp(join(requested ? await realpath(resolve(requested)) : await realpath(tmpdir()), 'manifest-rehearsal-'));
const checkouts = join(root, 'checkouts');
const artifacts = join(root, 'artifacts');
await mkdir(checkouts, { mode: 0o700 });
await mkdir(artifacts, { mode: 0o700 });
const write = (path, value) => writeFile(path, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
const read = path => readFile(path, 'utf8');
const json = async path => JSON.parse(await read(path));
const git = async (cwd, ...args) => (await execute('git', ['-C', cwd, ...args], { encoding: 'utf8' })).stdout.trim();
const arch = async (args, expected = 0, binary = cli) => {
  try {
    const { stdout } = await execute(process.execPath, [binary, ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    assert.equal(expected, 0, args.join(' '));
    return stdout.startsWith('{') ? JSON.parse(stdout) : stdout;
  } catch (error) {
    assert.equal(error.code, expected, `${args[0]}: ${error.stderr ?? error.message}`);
    return error.stdout?.startsWith('{') ? JSON.parse(error.stdout) : error.stderr;
  }
};
const commit = async (cwd, title) => {
  await git(cwd, 'add', '.');
  await git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.test', '-c', 'commit.gpgSign=false', 'commit', '-qm', title);
  return git(cwd, 'rev-parse', 'HEAD');
};
const config = (namespace, entities) => ({ version: '0.1', namespace, application: `component:${namespace}/app`, defaults: {
  system: 'system:rehearsal/platform', owner: `group:${namespace}/team`, lifecycle: 'production',
}, include: ['src/**/*'], output: 'arch.catalog.yaml', ...(entities ? { entities } : {}) });
const component = namespace => ({ apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name: 'app', namespace, description: 'Config-only worker' }, spec: { owner: 'team', lifecycle: 'production', type: 'service', system: 'system:rehearsal/platform' } });
const native = (kind, name, type) => ({ apiVersion: 'backstage.io/v1alpha1', kind, metadata: { name, namespace: 'rehearsal', description: `Synthetic ${name}` }, spec: { owner: 'group:rehearsal/team', ...(type ? { type } : {}) } });
const scopeFile = join(root, 'scope.json');
const scope = { version: '1', roots: ['checkouts'], repositories: [], exclude: ['excluded'], artifactDirectory: 'artifacts', mode: 'plan', batchSize: 3 };
const verifyBytes = value => createHash('sha256').update(value).digest('hex');
const addFixture = async index => {
  const id = index < 3 ? ['workspace', 'core', 'integrations'][index] : `repo-${index}`;
  const path = join(checkouts, id);
  if (index < 3) await cp(new URL(`examples/crm-source/${id}/`, toolkit), path, { recursive: true });
  else {
    await mkdir(path);
    for (const app of index === 3 ? ['client', 'worker'] : ['.']) {
      const directory = join(path, app);
      await mkdir(join(directory, 'src'), { recursive: true });
      const namespace = `rehearsal-${index}${app === '.' ? '' : `-${app}`}`;
      const entities = index === 4 ? [component(namespace), native('System', 'platform'), native('Resource', 'store', 'state')] : undefined;
      await write(join(directory, 'arch.config.yaml'), config(namespace, entities));
      if (index === 4) await write(join(directory, 'src/entry.py'), 'def use(): return 1\n');
      else await write(join(directory, 'src/entry.ts'), `// @arch component app ${app === 'client' ? 'website' : 'service'} -- Synthetic app\n// @arch reads resource:rehearsal/store\nexport const workload = 1;\n`);
    }
  }
  await git(path, 'init', '-q');
  return { id, path, revision: await commit(path, 'Baseline') };
};

try {
  const repos = [];
  for (let index = 0; index < 33; index += 4) repos.push(...await Promise.all(Array.from({ length: Math.min(4, 33 - index) }, (_, offset) => addFixture(index + offset))));
  const legacy = repos[5];
  const legacyFile = join(legacy.path, 'arch.catalog.yaml');
  await write(join(legacy.path, 'catalog-info.yaml'), '# Hand-maintained; keep this intact\n');
  const legacyConfig = join(legacy.path, 'arch.config.yaml');
  const legacyResource = native('Resource', 'legacy-storage', 'database');
  legacyResource.spec.architecture = { storagePolicy: { retention: { mechanism: 'TTL', scope: 'Synthetic draft', durationDays: 2 } } };
  await write(legacyConfig, config('rehearsal-5', [legacyResource]));
  await arch(['extract', '--root', legacy.path]);
  const modern = await read(legacyFile);
  const legacyCli = process.env.ARCH_LEGACY_CLI ? await realpath(process.env.ARCH_LEGACY_CLI) : undefined;
  if (legacyCli) {
    assert.match(await arch(['extract', '--root', legacy.path], 0, legacyCli), /^(?:updated|created):/);
    assert.match(await arch(['check', '--root', legacy.path], 0, legacyCli), /^Current:/);
  } else await write(legacyFile, modern.replace(/(line: )\d+/g, '$11').replace(/^        source:\n          line: \d+\n          path: arch\.config\.yaml\n/m, ''));
  const earlier = await read(legacyFile);
  assert.notEqual(earlier, modern);
  await write(scopeFile, { ...scope, roots: [], artifactDirectory: null });
  assert.equal((await arch(['inventory', '--scope', scopeFile])).coverage.repositories, 0);
  const entries = repos.map(({ id, path, revision }) => ({ id, path, revision }));
  const baselineStatus = await Promise.all(repos.map(repo => git(repo.path, 'status', '--porcelain')));
  await write(scopeFile, { ...scope, repositories: entries });
  const inventory = await arch(['inventory', '--scope', scopeFile]);
  assert.deepEqual(inventory.coverage, { repositories: 33, applications: 34, issuedInputs: 0 });
  assert.equal(inventory.repositories.find(repo => repo.repositoryId === legacy.id).status, 'legacy');
  const python = inventory.repositories.find(repo => repo.repositoryId === 'repo-4');
  assert.equal(python.sourceCoverage[0].declarations, 'yaml-only');
  assert.equal(python.sourceCoverage[0].audit, 'unsupported');
  assert.equal(python.sourceCoverage[0].write, 'never');
  assert.equal(python.apps[0].entities, 3);
  assert.deepEqual(await Promise.all(repos.map(repo => git(repo.path, 'status', '--porcelain'))), baselineStatus);
  assert.equal(await read(legacyFile), earlier);

  await arch(['check', '--root', legacy.path], 1);
  await arch(['extract', '--root', legacy.path]);
  await arch(['check', '--root', legacy.path]);
  assert.equal(await read(legacyFile), modern);
  assert.equal(await arch(['extract', '--root', legacy.path]), 'unchanged: arch.catalog.yaml (2 entities)\n');
  await write(join(root, 'legacy-before.yaml'), earlier);
  await write(join(root, 'legacy-after.yaml'), modern);
  const migration = await arch(['diff', 'legacy-before.yaml', 'legacy-after.yaml', '--root', root]);
  assert.equal(migration.entities.added.length + migration.entities.removed.length, 0);
  if (legacyCli) assert.deepEqual(migration.entities.changed.map(({ after, kind }) => [after.metadata.name, kind]), [['legacy-storage', 'source-only']]);
  assert.match(modern, /durationDays: 2/);
  await write(join(root, 'migration.json'), { version: '1', source: legacyCli ? 'separately supplied legacy CLI' : 'synthesized v0.1 baseline', stableRefs: ['component:rehearsal-5/app', 'resource:rehearsal/legacy-storage'], changes: migration.entities.changed.map(({ after, kind }) => ({ name: after.metadata.name, kind })) });
  assert.equal(await read(join(legacy.path, 'catalog-info.yaml')), '# Hand-maintained; keep this intact\n');

  const paused = await arch(['aggregate', '--scope', scopeFile, '--batches', '2']);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.batches.length, 2);
  assert.equal(paused.batches.flatMap(batch => batch.repositories).length, 6);
  await assert.rejects(read(join(artifacts, 'latest.json')), { code: 'ENOENT' });
  const continued = await arch(['aggregate', '--scope', scopeFile, '--resume', basename(paused.run)]);
  assert.equal(continued.included, 34);
  assert.ok(continued.reused >= 6);
  const damaged = (await readdir(join(paused.run, 'cache'))).find(file => file.endsWith('.yaml'));
  await write(join(paused.run, 'cache', damaged), 'damaged checkpoint');
  const recoveredCache = await arch(['aggregate', '--scope', scopeFile, '--resume', basename(paused.run)]);
  assert.equal(recoveredCache.rejected, 1);
  assert.equal(recoveredCache.reused, continued.reused - 1);

  const full = await arch(['aggregate', '--scope', scopeFile]);
  assert.equal(full.included, 34);
  assert.equal(full.snapshot, false);
  const fullBytes = await read(join(full.run, 'combined.yaml'));
  assert.equal(await read(join(continued.run, 'combined.yaml')), fullBytes);
  assert.equal(await read(join(recoveredCache.run, 'combined.yaml')), fullBytes);
  const provenance = await json(join(full.run, 'provenance.json'));
  assert.equal(provenance.entities['component:demo/discount-preview'].repositoryId, 'workspace');
  assert.equal(provenance.entities['component:demo/place-order'].repositoryId, 'core');
  assert.equal(provenance.entities['component:demo/order-notifier'].repositoryId, 'integrations');
  const auditStarted = performance.now();
  const sample = ['customer-search', 'customer-results', 'customer-summary', 'discount-preview', 'discount-preview', 'order-confirmation', 'order-service', 'place-order', 'place-order', 'order-notifier', 'order-notifier', 'account-sync'];
  const targets = ['api:demo/customer-api', 'resource:demo/selected-customer', 'resource:demo/selected-customer', 'resource:demo/selected-customer', 'api:demo/pricing-api', 'api:demo/order-api', 'component:demo/place-order', 'resource:demo/order-db', 'api:demo/purchase-events', 'api:demo/purchase-events', 'api:demo/sms-api', 'api:demo/external-crm-api'];
  const kinds = ['calls', 'writes', 'reads', 'reads', 'calls', 'calls', 'depends-on', 'writes', 'publishes', 'subscribes', 'calls', 'calls'];
  const expectedCalls = ['customers.search', 'selection.write', 'selection.read', 'selection.read', 'pricing.estimate', 'orders.create', 'placeOrder', 'ports.store.write', 'ports.events.publish', null, 'sms.send', 'ports.external.upsert'];
  const expectedRepos = ['core', 'workspace', 'workspace', 'workspace', 'core', 'core', 'core', 'core', 'core', 'core', 'integrations', 'integrations'];
  const sampled = { confirmed: 0, missing: 0, incorrect: 0, uncheckable: 0 };
  const codeEvidence = [];
  for (const [index, name] of sample.entries()) {
    const ref = `component:demo/${name}`;
    const edge = `edge-${verifyBytes(JSON.stringify([ref, kinds[index], targets[index]]))}`;
    const origin = provenance.edges[edge];
    if (!origin) { sampled.missing++; continue; }
    const repo = repos.find(entry => entry.id === origin.repositoryId);
    if (!repo) { sampled.uncheckable++; continue; }
    const text = await read(join(repo.path, origin.path));
    const lines = text.split(/\r?\n/);
    const evidence = lines[origin.line - 1];
    if (!(evidence.includes(targets[index]) || evidence.includes(`@arch component ${name} `))) { sampled.incorrect++; continue; }
    sampled.confirmed++;
    const target = provenance.entities[targets[index]];
    const provider = repos.find(entry => entry.id === expectedRepos[index]);
    assert.equal(target.repositoryId, provider.id, targets[index]);
    const declaration = (await read(join(provider.path, target.path))).split(/\r?\n/).slice(target.line - 1).join('\n').split('*/', 1)[0];
    assert.match(declaration, /^\s*\*\s+@arch (?:entity|component)\b/);
    const localName = targets[index].split('/').at(-1);
    assert.ok(declaration.includes(`"name": "${localName}"`) || declaration.includes(`@arch component ${localName} `), targets[index]);
    const file = ts.createSourceFile(origin.path, text, ts.ScriptTarget.Latest, true);
    const calls = [];
    const visit = node => {
      if (ts.isCallExpression(node) && node.expression.getText(file) === expectedCalls[index]) calls.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
      ts.forEachChild(node, visit);
    };
    visit(file);
    assert.equal(calls.length, expectedCalls[index] === null ? 0 : 1, `${ref} -> ${targets[index]}`);
    codeEvidence.push({ source: ref, target: targets[index], type: kinds[index], declaration: origin, provider: target, expression: expectedCalls[index], callLine: calls[0], status: calls.length ? 'confirmed-static-call' : 'uncheckable-subscription-wiring' });
  }
  assert.deepEqual(sampled, { confirmed: 12, missing: 0, incorrect: 0, uncheckable: 0 });
  await write(join(root, 'sample-code.json'), codeEvidence);
  const sampleMilliseconds = Math.round(performance.now() - auditStarted);
  const manifest = await json(join(full.run, 'manifest.json'));
  assert.equal(manifest.inputs.length, 34);
  await write(scopeFile, { ...scope, repositories: entries.toReversed() });
  const repeat = await arch(['aggregate', '--scope', scopeFile]);
  assert.equal(await read(join(repeat.run, 'combined.yaml')), fullBytes);
  assert.deepEqual(await json(join(repeat.run, 'provenance.json')), provenance);
  const slice = await arch(['aggregate', '--scope', scopeFile, '--slice', 'component:demo/agent-console']);
  assert.equal(slice.included, 2);
  assert.equal(slice.snapshot, true);
  const latest = await read(join(artifacts, 'latest.json'));

  await write(scopeFile, { ...scope, repositories: [...entries, { id: 'unavailable', path: 'missing' }, { id: 'archived', remote: 'https://example.test/archive', archived: true }] });
  assert.equal((await arch(['aggregate', '--scope', scopeFile], 2)).status, 'failed');
  const partial = await arch(['aggregate', '--scope', scopeFile, '--partial']);
  assert.equal(partial.status, 'partial');
  assert.equal((await json(join(partial.run, 'manifest.json'))).skipped[0].repositoryId, 'unavailable');
  assert.equal(await read(join(artifacts, 'latest.json')), latest);

  const core = repos[1];
  const contractSource = join(core.path, 'src/catalog.ts');
  const contractBefore = await read(contractSource);
  await write(contractSource, contractBefore.replace('Synthetic customer lookup contract', 'Synthetic customer lookup contract revision two'));
  const updatedCore = await commit(core.path, 'Update synthetic contract description');
  const updatedEntries = entries.map(entry => entry.id === core.id ? { ...entry, revision: updatedCore } : entry);
  await write(scopeFile, { ...scope, repositories: updatedEntries });
  const refreshed = await arch(['aggregate', '--scope', scopeFile, '--resume', basename(repeat.run)]);
  assert.equal(refreshed.rejected, 1);
  assert.equal(refreshed.reused, 33);
  assert.equal((await json(join(refreshed.run, 'revalidation.json'))).inputs, 33);
  const refreshedControl = await arch(['aggregate', '--scope', scopeFile]);
  assert.equal(await read(join(refreshed.run, 'combined.yaml')), await read(join(refreshedControl.run, 'combined.yaml')));
  const refreshedManifest = await json(join(refreshed.run, 'manifest.json'));
  assert.equal(refreshedManifest.inputs.find(input => input.repositoryId === core.id).revision, updatedCore);
  assert.equal(refreshedManifest.inputs.length, 34);
  assert.notEqual(await read(join(refreshed.run, 'combined.yaml')), fullBytes);
  const latestAfterUpdate = await read(join(artifacts, 'latest.json'));

  const limits = [];
  for (const id of ['large-one', 'large-two']) {
    const path = join(checkouts, id);
    await mkdir(path);
    const app = component(id);
    app.spec.system = `system:${id}/platform`;
    await write(join(path, 'arch.config.yaml'), config(id, [app, { apiVersion: 'backstage.io/v1alpha1', kind: 'API', metadata: { name: 'bulk', namespace: id, description: 'Large synthetic contract' }, spec: { owner: 'team', lifecycle: 'production', type: 'openapi', definitionFile: 'bulk.yaml' } }]));
    await write(join(path, 'bulk.yaml'), `openapi: 3.0.3\ninfo:\n  title: Bulk\n  version: '1'\n  description: ${'x'.repeat(8 * 1024 * 1024)}\npaths: {}\n`);
    await git(path, 'init', '-q');
    limits.push({ id, path, revision: await commit(path, 'Valid oversized union input') });
  }
  await write(scopeFile, { ...scope, roots: [], repositories: limits });
  const tooLarge = await arch(['aggregate', '--scope', scopeFile], 2);
  assert.match(tooLarge.reason, /exceeds 16 MiB/);
  const smaller = await arch(['aggregate', '--scope', scopeFile, '--repository', limits[0].id]);
  assert.equal(smaller.included, 1);
  assert.equal(await read(join(artifacts, 'latest.json')), latestAfterUpdate);

  const conflict = repos.at(-1);
  const conflictConfig = join(conflict.path, 'arch.config.yaml');
  const old = await read(conflictConfig);
  await write(conflictConfig, config('rehearsal-30'));
  await write(scopeFile, { ...scope, roots: [], repositories: updatedEntries });
  const failed = await arch(['aggregate', '--scope', scopeFile], 2);
  assert.equal((await json(join(failed.run, 'journal.json'))).conflicts[0].ref, 'component:rehearsal-30/app');
  assert.equal(await read(join(artifacts, 'latest.json')), latestAfterUpdate);
  await write(conflictConfig, old);
  await write(scopeFile, { ...scope, roots: [], repositories: updatedEntries.map(entry => entry.id === legacy.id ? { ...entry, catalog: 'arch.catalog.yaml', sha256: '0'.repeat(64) } : entry) });
  assert.equal((await arch(['aggregate', '--scope', scopeFile], 2)).status, 'failed');
  await write(scopeFile, { ...scope, roots: [], repositories: updatedEntries.map(entry => entry.id === legacy.id ? { ...entry, revision: '0'.repeat(40) } : entry) });
  assert.equal((await arch(['aggregate', '--scope', scopeFile], 2)).status, 'failed');
  assert.equal(await read(join(artifacts, 'latest.json')), latestAfterUpdate);
  const outside = join(root, 'outside');
  await mkdir(outside);
  if (process.platform !== 'win32') {
    await symlink(outside, join(checkouts, 'outside-link'));
    await write(scopeFile, { ...scope, exclude: ['large-one', 'large-two'], repositories: updatedEntries });
    assert.equal((await arch(['inventory', '--scope', scopeFile])).coverage.repositories, 33);
  }

  const workspace = repos[0];
  const file = join(workspace.path, 'src/customer-results.ts');
  const source = await read(file);
  const originalRules = '# Existing rules with no final newline';
  await write(join(workspace.path, 'AGENTS.md'), originalRules);
  await arch(['integration', 'preview', '--root', workspace.path]);
  await arch(['integration', 'install', '--root', workspace.path]);
  assert.deepEqual((await arch(['integration', 'install', '--root', workspace.path])).files, []);
  const bindings = { version: '1', managed: ['component:demo/customer-results'], bindings: [
    { module: 'src/clients.ts', export: 'customers', member: 'get', ref: 'api:demo/customer-api', type: 'calls', operation: 'GetCustomer', responseType: 'CustomerSummary', selectArgument: 1 },
    { module: 'src/clients.ts', export: 'basket', member: 'read', ref: 'resource:demo/basket-store', type: 'reads' },
  ] };
  await write(join(workspace.path, 'arch.bindings.json'), bindings);
  await arch(['extract', '--root', workspace.path]);
  const maintenanceBase = await commit(workspace.path, 'Synthetic integration');
  const updateStarted = performance.now();
  await write(file, source.replace('return customer.displayName;', 'return customer.displayName + customer.tier;'));
  await arch(['check', '--root', workspace.path]);
  const audit = ['--root', workspace.path, '--base', maintenanceBase, '--worktree'];
  const finding = await arch(['audit', ...audit, '--strict'], 1);
  assert.ok(finding.findings.some(entry => entry.field === 'tier' && entry.status === 'stale'));
  const fieldPlan = await arch(['maintain', ...audit]);
  assert.equal((await arch(['maintain', ...audit, '--apply', '--expected', maintenanceBase, '--plan', fieldPlan.planId])).applied, true);
  await arch(['check', '--root', workspace.path]);
  await arch(['audit', ...audit, '--strict']);
  const updateMilliseconds = Math.round(performance.now() - updateStarted);
  const after = await commit(workspace.path, 'Synthetic source and declaration update');
  await arch(['audit', '--root', workspace.path, '--base', maintenanceBase, '--head', after, '--strict']);
  await execute(process.execPath, [fileURLToPath(new URL('ci-check.mjs', import.meta.url)), '--cli', cli, '--root', workspace.path, '--base', maintenanceBase, '--head', after, '--strict']);
  const dependencyStart = performance.now();
  const withField = await read(file);
  await write(file, withField.replace('import { customers, selection }', 'import { basket, customers, selection }').replace('return customer.displayName + customer.tier;', 'basket.read(); return customer.displayName + customer.tier;'));
  await arch(['check', '--root', workspace.path]);
  const dependencyAudit = ['--root', workspace.path, '--base', after, '--worktree'];
  const dependency = await arch(['audit', ...dependencyAudit, '--strict'], 1);
  assert.ok(dependency.findings.some(entry => entry.kind === 'missing-relation' && entry.target === 'resource:demo/basket-store'));
  const dependencyPlan = await arch(['maintain', ...dependencyAudit]);
  assert.equal((await arch(['maintain', ...dependencyAudit, '--apply', '--expected', after, '--plan', dependencyPlan.planId])).applied, true);
  await arch(['check', '--root', workspace.path]);
  await arch(['audit', ...dependencyAudit, '--strict']);
  const dependencyMilliseconds = Math.round(performance.now() - dependencyStart);
  await arch(['integration', 'remove', '--root', workspace.path]);
  assert.equal(await read(join(workspace.path, 'AGENTS.md')), originalRules);
  await arch(['integration', 'install', '--root', workspace.path]);
  await git(workspace.path, 'restore', '--source', maintenanceBase, '--', 'src/customer-results.ts', 'arch.catalog.yaml');
  await arch(['check', '--root', workspace.path]);

  const result = { version: '1', classification: 'synthetic only', repositories: 33, applications: 34, inputs: 34, combinedSha256: verifyBytes(fullBytes), sampled, sampledCode: { confirmed: codeEvidence.filter(entry => entry.callLine).length, uncheckable: codeEvidence.filter(entry => !entry.callLine).length }, legacy: legacyCli ? 'separately supplied legacy CLI' : 'synthesized v0.1 baseline', toolMilliseconds: { sample: sampleMilliseconds, maintenance: updateMilliseconds, dependency: dependencyMilliseconds }, checks: {
    emptyScope: true, existingAndManual: true, maintenance: true, committedAudit: true, localCiAdapter: true, rollbackAndReinstall: true,
    fullAndSlice: true, stableOrder: true, missingAndArchived: true, duplicate: true, invalidDigest: true, wrongRevision: true, latestPreserved: true, contractUpdate: true, aggregateLimit: true,
    resumedBatches: paused.batches.length, reusedInputs: continued.reused, corruptCacheRefused: recoveredCache.rejected,
  }, full: full.run, slice: slice.run };
  await write(join(root, 'rehearsal.json'), result);
  console.log(JSON.stringify({ ...result, root }, null, 2));
} catch (error) {
  console.error(`Failed synthetic rehearsal is retained at: ${root}`);
  throw error;
}