import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { parse as parseYaml, stringify } from 'yaml';
import { buildCrmSite } from '../scripts/build-crm-site.mjs';
import { yamlBrowserAsset } from '../src/browser-assets.ts';
import { diffCatalogs, mergeCatalogs } from '../src/catalog.ts';
import { analyzeDrift } from '../src/drift.ts';
import { buildExplorer } from '../src/explore.ts';
import { viewerModel } from '../src/projection.ts';
import { querySnapshot } from '../src/queries.ts';
import { edgeId, loadSnapshot } from '../src/snapshot.ts';
import { fingerprint, readLocal, searchCatalog, searchIndex, validateJourneys, viewStore } from '../viewer/research.js';
import { impact } from '../viewer/impact.js';
import { parseCatalogYaml } from '../src/yaml.ts';
import { edgeSourceOnly } from '../src/compare.ts';

test('moving an operation source changes only coordinates of both the entity and edge', async () => {
  const before = await parseCatalogYaml(await readFile('examples/crm/workspace.yaml', 'utf8'));
  const lookup = entries => entries.find(item => item.metadata.name === 'customer-summary')
    .spec.architecture.interactions.find(edge => edge.type === 'calls').operations[0];
  lookup(before).source = { path: 'workspace.yaml', line: 228 };
  const after = structuredClone(before);
  lookup(after).source.line++;
  const diff = await diffCatalogs(before, after);
  assert.deepEqual(diff.entities.changed.map(change => change.kind), ['source-only']);
  assert.deepEqual(diff.edges.changed.map(change => edgeSourceOnly(change.before, change.after)), [true]);
  lookup(after).response.usedFields = ['tier'];
  assert.equal((await diffCatalogs(before, after)).entities.changed[0].kind, 'content');
});

test('search can reveal all matches without losing filtered counts', () => {
  const entries = Array.from({ length: 300 }, (_, ref) => ({ ref, text: 'api:load/items' }));
  const visible = ref => ref >= 10;
  for (const limit of [120, 240, 360]) {
    const result = searchCatalog(entries, 'api:load/', visible, limit);
    assert.deepEqual([result.total, result.hidden, result.hits.length], [300, 10, Math.min(290, limit)]);
  }
});

test('loopback YAML asset routing supports the bundled schema modules and rejects outside paths', async () => {
  const path = yamlBrowserAsset('/vendor/yaml/dist/schema/yaml-1.1/timestamp.js');
  assert.match(await readFile(path, 'utf8'), /timestamp/);
  assert.equal(yamlBrowserAsset('/vendor/yaml/../index.js'), undefined);
  assert.equal(yamlBrowserAsset('/vendor/yaml/%2e%2e/index.js'), undefined);
  assert.equal(await readLocal({ size: 16 * 1024 * 1024, text: async () => 'boundary' }), 'boundary');
  await assert.rejects(readLocal({ size: 16 * 1024 * 1024 + 1, text() { throw Error('Should not read this file'); } }), /exceeds 16 MiB/);
});

test('CRM build preloads combined YAML and shares projection with the Node viewer', async context => {
  const root = await mkdtemp(join(tmpdir(), 'arch-crm-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  await buildCrmSite(root);
  const read = file => readFile(join(root, file), 'utf8');
  assert.match(await read('index.html'), /name="default-manifest" content="combined\.yaml"/);
  assert.match(await read('index.html'), /src="\.\/app\.js"/);
  const inputs = await Promise.all(['workspace', 'core', 'integrations'].map(async name => parseCatalogYaml(await read(`catalogs/${name}.yaml`))));
  const combined = await read('combined.yaml');
  const parsed = await parseCatalogYaml(combined);
  const merged = await mergeCatalogs(inputs);
  for (const entity of merged.entities) {
    const { path, line } = entity.spec.architecture.source;
    assert.ok((await read(`catalogs/${path}`)).split('\n')[line - 1].includes(`name: ${entity.metadata.name},`));
  }
  assert.deepEqual(merged.unresolved, ['api:demo/reporting-api']);
  assert.equal(parsed.length, merged.entities.length);
  const workspace = inputs[0];
  const select = (entities, name) => entities.find(entity => entity.metadata.name === name);
  const interactions = entity => entity.spec.architecture.interactions ?? [];
  assert.deepEqual(workspace.filter(entity => entity.spec.type === 'website').map(entity => entity.metadata.name), ['agent-console']);
  assert.equal(workspace.filter(entity => entity.spec.type === 'page').length, 4);
  assert.equal(workspace.filter(entity => entity.spec.type === 'state').length, 3);
  assert.deepEqual([...new Set(workspace.map(entity => entity.spec.owner))].sort(), ['group:demo/customers-ui', 'group:demo/external', 'group:demo/orders-ui', 'group:demo/workspace']);
  assert.deepEqual(interactions(select(workspace, 'agent-console')).filter(edge => edge.type === 'hosts').map(edge => edge.target), ['component:demo/customer-desk', 'component:demo/order-desk']);
  for (const name of ['agent-console', 'customer-desk', 'order-desk']) assert.ok(!interactions(select(workspace, name)).some(edge => edge.type === 'calls'));
  const profile = interactions(select(workspace, 'customer-summary')).find(edge => edge.type === 'calls').operations[0].response;
  assert.deepEqual([profile.schemaFields.length, profile.selectedFields.length, profile.usedFields.length], [5, 3, 2]);
  const mentions = workspace.flatMap(entity => interactions(entity).filter(edge => edge.target === 'api:demo/customer-api').map(edge => [entity.metadata.name, edge.operations?.find(operation => operation.name === 'GetCustomer')?.response]));
  assert.deepEqual(mentions.filter(([, response]) => response?.usedFields.includes('tier')).map(([name]) => name).sort(), ['customer-summary', 'discount-preview', 'loyalty-information']);
  assert.deepEqual(mentions.filter(([, response]) => response?.selectedFields.includes('tier') && !response.usedFields.includes('tier')).map(([name]) => name), ['customer-results']);
  assert.ok(mentions.some(([name, response]) => name === 'purchase-history' && response === undefined));
  const stateAccess = (name, type, target) => interactions(select(workspace, name)).some(edge => edge.type === type && edge.target === `resource:demo/${target}`);
  assert.ok(stateAccess('customer-results', 'writes', 'selected-customer'));
  assert.ok(stateAccess('order-confirmation', 'reads', 'selected-customer'));
  assert.ok(stateAccess('product-selector', 'writes', 'basket-store'));
  assert.ok(stateAccess('shopping-basket', 'reads', 'basket-store'));
  const definition = name => parseYaml(select(merged.entities, name).spec.definition);
  assert.equal(definition('order-api').paths['/orders'].post.operationId, 'CreateOrder');
  assert.ok(select(merged.entities, 'order-service').spec.dependsOn.includes('component:demo/place-order'));
  const handler = interactions(select(merged.entities, 'place-order'));
  assert.ok(handler.some(edge => edge.type === 'writes' && edge.target === 'resource:demo/order-db'));
  assert.ok(handler.some(edge => edge.type === 'publishes' && edge.target === 'api:demo/purchase-events'));
  assert.deepEqual(inputs[2].filter(entity => interactions(entity).some(edge => edge.type === 'subscribes' && edge.target === 'api:demo/purchase-events')).map(entity => entity.metadata.name).sort(), ['order-notifier', 'purchase-analytics']);
  assert.match(interactions(select(inputs[2], 'order-notifier')).find(edge => edge.target === 'api:demo/sms-api').description, /when notifications are enabled/);
  assert.equal(select(merged.entities, 'catalog-cache').spec.architecture.storagePolicy.retention.durationDays, 1);
  assert.equal(select(merged.entities, 'customer-db').spec.architecture.storagePolicy.access.length, 3);
  const { parse, open } = await import(pathToFileURL(join(root, 'static-catalog.js')).href);
  assert.deepEqual(await parse(combined), { loaded: true, ...viewerModel(await buildExplorer(inputs), edgeId) });
  assert.deepEqual(await parse(await read('catalogs/workspace.yaml')), { loaded: true, ...viewerModel(await buildExplorer([inputs[0]]), edgeId) });
  await assert.rejects(parse('not a manifest'), /Invalid architecture catalog/);
  await assert.rejects(parse(`${combined}\n---\n${await read('catalogs/workspace.yaml')}`), /Duplicate entity/);
  const withSpec = (name, fields) => parsed.map(entity => stringify(entity.metadata.name === name ? { ...entity, spec: { ...entity.spec, ...fields } } : entity)).join('---\n');
  await assert.rejects(parse(withSpec('pricing-service', { providesApis: ['api:demo/invalid-provider'] })), /provid|API/i);
  await assert.rejects(parse(withSpec('agent-console', { subcomponentOf: 'component:demo/navigation' })), /cycle/i);
  const snapshot = await loadSnapshot(join(root, 'snapshot.json'));
  const model = await parse(combined);
  const nodeMap = new Map(model.nodes.map(node => [node.ref, node]));
  const edgeMap = new Map(model.edges.map(edge => [edge.id, edge]));
  const bundle = JSON.parse(await read('journeys.json'));
  const catalogId = await fingerprint(combined);
  const journeys = validateJourneys(bundle, catalogId, nodeMap, edgeMap);
  for (const journey of journeys) {
    const node = querySnapshot(snapshot, 'get_scenario', { id: journey.id });
    const steps = entry => entry.steps.map(step => [step.title, step.edge.id, step.condition, step.operation]);
    assert.deepEqual(steps(journey), steps(node));
  }
  assert.equal(journeys.length, 3);
  assert.throws(() => validateJourneys(bundle, 'different-version', nodeMap, edgeMap), /do not match/);
  const invalidStep = structuredClone(bundle);
  invalidStep.scenarios[0].steps[0].edgeId = 'edge-unknown';
  assert.throws(() => validateJourneys(invalidStep, catalogId, nodeMap, edgeMap), /unknown declaration/);
  const index = searchIndex(model.nodes, model.edges);
  assert.equal(searchCatalog(index, 'TIER').hits.filter(hit => hit.group === 'Field' && hit.label.includes('response · usedFields')).length, 3);
  assert.ok(searchCatalog(index, 'getcustomer').hits.some(hit => hit.group === 'Operation'));
  assert.ok(searchCatalog(index, 'order-db').hits.some(hit => hit.group === 'Resource'));
  assert.ok(searchCatalog(index, 'group:demo/orders-ui').hits.some(hit => hit.ref === 'component:demo/discount-preview'));
  assert.equal(searchCatalog(index, 'TIER', () => false).hidden, searchCatalog(index, 'TIER').total);
  const unavailable = viewStore(catalogId, { getItem() { throw Error('denied'); } });
  unavailable.write([{ name: 'Example', fragment: '#mode=frontend' }]);
  assert.equal(unavailable.volatile, true);
  assert.equal(unavailable.entries.length, 1);
  const incident = new Map();
  for (const edge of model.edges) for (const endpoint of new Set([edge.source, edge.target])) incident.set(endpoint, [...(incident.get(endpoint) ?? []), edge]);
  const result = impact({ ref: 'api:demo/customer-api', operation: 'GetCustomer', direction: 'response', field: 'tier' }, nodeMap, incident);
  assert.deepEqual(result.consumers.filter(item => item.level === 1).map(item => item.ref), ['component:demo/customer-summary', 'component:demo/discount-preview', 'component:demo/loyalty-information']);
  assert.deepEqual([...new Set(result.consumers.map(item => item.page).filter(Boolean))].sort(), ['component:demo/create-order-page', 'component:demo/customer-profile-page']);
  assert.equal(result.findings.find(item => item.ref === 'component:demo/customer-results').status, 'selected-not-used');
  assert.equal(result.findings.find(item => item.ref === 'component:demo/purchase-history').status, 'details-unknown');
  const load = file => import(pathToFileURL(join(root, file)).href);
  const { projectCatalogs } = await load('projection.js');
  const { compareCatalogs, edgeSourceOnly } = await load('compare.js');
  const { compareRuntime } = await load('runtime.js');
  const { default: validateEvidence } = await load('evidence-validator.js');
  const after = await read('after.yaml');
  const next = await parseCatalogYaml(after);
  const afterSource = select(next, 'loyalty-information').spec.architecture.source;
  assert.equal(after.split('\n')[afterSource.line - 1].trim(), 'name: loyalty-information');
  const beforeProjection = projectCatalogs([parsed]);
  const afterProjection = projectCatalogs([next]);
  const report = compareCatalogs(beforeProjection, afterProjection);
  assert.deepEqual(report, await diffCatalogs(parsed, next));
  assert.deepEqual(compareCatalogs(afterProjection, beforeProjection), await diffCatalogs(next, parsed));
  assert.deepEqual(report.entities.removed.map(entity => entity.metadata.name), ['order-details']);
  assert.equal(report.entities.changed.find(change => change.after.metadata.name === 'loyalty-information').kind, 'source-only');
  assert.ok(report.edges.changed.some(change => edgeSourceOnly(change.before, change.after)));
  assert.ok(report.edges.changed.some(change => !edgeSourceOnly(change.before, change.after)));
  const evidence = JSON.parse(await read('runtime.json'));
  assert.equal(validateEvidence(evidence), true);
  const runtime = compareRuntime(beforeProjection, evidence);
  assert.deepEqual(runtime, await analyzeDrift([parsed], evidence));
  assert.deepEqual(runtime.findings.map(finding => finding.status).sort(), ['confirmed', 'not_observed', 'undeclared', 'unresolved']);
  assert.equal(validateEvidence({ ...evidence, version: '9' }), false);
  for (const path of ['../catalog.yaml', '//example.test/catalog.yaml', 'https://example.test/catalog.yaml']) {
    await assert.rejects(open(path, 'https://example.test/project/'), /relative YAML path/);
  }
});
