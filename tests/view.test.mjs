import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { get } from 'node:http';
import { test } from 'node:test';
import { runCli } from '../src/cli.ts';
import { startViewer } from '../src/view.ts';
import { layoutGraph, nodeWidth, routeEdge } from '../viewer/layout.js';
import { registerTools } from '../viewer/webmcp.js';
import { projectStorage, projectUsage } from '../viewer/usage.js';
import { encodeCatalogYaml } from '../src/yaml.ts';

const commerce = JSON.parse(await readFile(new URL('./fixtures/commerce.json', import.meta.url), 'utf8'));
const catalogs = commerce.repositories.map(repository => repository.entities);

test('view opens a selected catalog without changing the initial server model', async context => {
  const { server, url } = await startViewer([], 0);
  context.after(() => new Promise(resolve => server.close(resolve)));
  const headers = { Origin: url, 'Content-Type': 'application/yaml' };
  const initial = await (await fetch(`${url}/api/catalog`)).json();
  assert.equal(initial.loaded, false);
  assert.deepEqual(initial.nodes, []);
  const entities = structuredClone(catalogs.flat());
  const call = entities.flatMap(entity => entity.spec.architecture.interactions ?? []).find(edge => edge.type === 'calls');
  call.operations = [{ name: 'GetBasket', request: { type: 'BasketInput' },
    response: { type: 'Basket', selectedFields: ['id', 'items'], usedFields: ['id'] } }];
  const store = entities.find(entity => entity.kind === 'Resource');
  const policy = { access: [{ principal: 'group:default/auditors', action: 'read', effect: 'allow', condition: 'Approved cases only' }],
    retention: { mechanism: 'TTL', scope: 'Archive entries', durationDays: 30 } };
  store.spec.architecture.storagePolicy = policy;
  const body = await encodeCatalogYaml(entities);
  const opened = await fetch(`${url}/api/open-catalog`, { method: 'POST', headers, body });
  assert.equal(opened.status, 200);
  const catalog = await opened.json();
  assert.equal(catalog.loaded, true);
  assert.equal(catalog.nodes.length, catalogs.flat().length);
  assert.deepEqual(catalog.edges.find(edge => edge.operations).operations, call.operations);
  assert.deepEqual(catalog.nodes.find(node => node.name === store.metadata.name).storagePolicy, policy);
  assert.ok(!catalog.edges.some(edge => edge.source === policy.access[0].principal));
  assert.equal(catalog.tools, undefined);
  assert.equal((await fetch(`${url}/api/open-catalog`, { method: 'POST', headers, body: 'not a catalog' })).status, 400);
  assert.equal((await fetch(`${url}/api/open-catalog`, { method: 'POST', headers: { ...headers, Origin: 'https://other.example' }, body })).status, 403);
  assert.ok(catalog.edges.some(edge => edge.type === 'hosts' && !edge.operations));
  assert.deepEqual(await (await fetch(`${url}/api/catalog`)).json(), initial);
});

test('view serves a read-only validated model on loopback', async context => {
  const { server, url } = await startViewer(catalogs, 0);
  context.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  assert.equal(server.address().address, '127.0.0.1');
  assert.match(await (await fetch(url)).text(), /id="graph"[\s\S]*id="inspector"/);
  for (const asset of ['style.css', 'app.js', 'layout.js', 'usage.js', 'webmcp.js']) {
    assert.equal((await fetch(`${url}/${asset}`)).status, 200, asset);
  }
  const response = await fetch(`${url}/api/catalog`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const model = await response.json();
  assert.equal(model.usageAvailable, true);
  assert.ok(model.roots.length);
  assert.ok(model.nodes.some(node => node.children.length));
  assert.ok(model.nodes.some(node => node.kind === 'API' && node.definition.includes('openapi')));
  assert.ok(model.nodes.every(node => node.kind === 'API' || node.definition === undefined));
  assert.ok(model.overview.some(edge => edge.type.startsWith('via api:')));
  const binding = model.overview.find(edge => edge.type.startsWith('via api:'));
  assert.equal(binding.evidenceIds.length, 2);
  assert.ok(binding.evidenceIds.every(id => model.edges.some(edge => edge.id === id)));
  assert.equal(model.tools, undefined);
  assert.ok(model.contracts.some(contract => contract.status === 'resolved'));
  assert.equal((await fetch(`${url}/api/catalog`, { method: 'POST' })).status, 403);
  assert.equal(await new Promise((resolve, reject) => {
    get(`${url}/api/catalog`, { headers: { Host: 'other.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).once('error', reject);
  }), 403);
  assert.equal((await fetch(`${url}/package.json`)).status, 404);
});

test('usage separates direct relationships from API consumers without counting containment or creating calls', () => {
  const focus = 'component:example/service';
  const caller = 'component:example/caller';
  const child = 'component:example/child';
  const subscriber = 'component:example/subscriber';
  const api = 'api:example/service-api';
  const events = 'api:example/updates';
  const edges = [
    { source: caller, type: 'depends-on', target: focus },
    { source: child, type: 'part-of', target: focus },
    { source: focus, type: 'provides', target: api },
    { source: caller, type: 'calls', target: api },
    { source: focus, type: 'publishes', target: events },
    { source: subscriber, type: 'subscribes', target: events },
    { source: focus, type: 'calls', target: api },
    { source: focus, type: 'provides', target: 'api:example/unused' },
  ];
  const incident = new Map([focus, api, events].map(ref => [ref, edges.filter(edge => edge.source === ref || edge.target === ref)]));
  const result = projectUsage(focus, incident);
  assert.deepEqual(result.direct, [edges[0]]);
  assert.deepEqual(result.bindings.map(binding => binding.consumers), [[edges[3]], [edges[5]]]);
  assert.deepEqual(result.edges, [edges[0], edges[2], edges[3], edges[4], edges[5]]);
  assert.equal(result.count, 2);
  assert.ok(!result.members.includes(child));
  assert.equal(projectUsage(child, incident).count, 0);
});

test('storage includes only declared reads and writes, keeping categories specific to each edge', () => {
  const target = 'resource:example/store';
  const source = 'component:example/client';
  const edges = [
    { source, target, type: 'reads', dataCategories: ['Product preferences'] },
    { source, target, type: 'writes' },
    { source: 'component:example/other', target, type: 'depends-on' },
    { source: 'component:example/shared', target, type: 'shares-state' },
  ];
  const result = projectStorage(target, new Map([[target, edges]]));
  assert.deepEqual(result.members, [target, source]);
  assert.deepEqual(result.readers, [edges[0]]);
  assert.deepEqual(result.writers, [edges[1]]);
  assert.deepEqual(projectStorage(target, new Map()).writers, []);
  const other = { ...edges[1], source: 'component:example/writer' };
  const group = projectStorage(target, new Map([[target, [...edges, other]]]));
  for (const vertical of [false, true]) {
    const layout = layoutGraph(group.members, group.edges, vertical, undefined, target);
    const axis = vertical ? 'y' : 'x';
    assert.equal(layout.positions.get(source)[axis], layout.positions.get(other.source)[axis]);
    assert.ok(layout.positions.get(target)[axis] > layout.positions.get(source)[axis]);
    const cross = vertical ? 'x' : 'y';
    assert.equal(routeEdge(layout, edges[1], vertical, 1, 13)[cross] - routeEdge(layout, edges[0], vertical, 0, -13)[cross], 26);
  }
});

test('WebMCP registers only on demand and delegates tools to the shared query and view handlers', async () => {
  const tools = { run_checks: { description: 'Checks', inputSchema: { type: 'object' } } };
  const registered = new Map();
  const context = { registerTool: tool => registered.set(tool.name, tool) };
  const query = async (name, args) => ({ name, args });
  const focus = args => ({ focused: args.edgeId });
  assert.equal(await registerTools(context, undefined, query, focus), false);
  assert.equal(registered.size, 0);
  assert.equal(await registerTools(undefined, tools, query, focus), false);
  assert.equal(await registerTools(context, tools, query, focus), true);
  assert.equal(registered.get('run_checks').annotations.readOnlyHint, true);
  assert.deepEqual(await registered.get('run_checks').execute({ limit: 2 }), { name: 'run_checks', args: { limit: 2 } });
  assert.equal(registered.get('show_view').annotations.readOnlyHint, false);
  assert.deepEqual(registered.get('show_view').execute({ edgeId: 'edge-fixture' }), { focused: 'edge-fixture' });
});

test('view keeps each branch together on desktop and bounds mobile row width', () => {
  const nodes = ['entry', 'frontend', 'router', 'cart', 'quote', 'interview'];
  const edges = [
    ['entry', 'frontend'], ['entry', 'router'], ['frontend', 'interview'],
    ['router', 'cart'], ['router', 'quote'], ['interview', 'entry'],
  ].map(([source, target]) => ({ source, target, type: 'calls' }));
  const desktop = layoutGraph(nodes, edges, false, 'entry');
  assert.ok(desktop.positions.get('interview').y < desktop.positions.get('cart').y);
  assert.ok(desktop.positions.get('interview').x - desktop.positions.get('frontend').x > nodeWidth);
  const mobile = layoutGraph(nodes, edges, true, 'entry');
  const counts = new Map();
  for (const { y } of mobile.positions.values()) counts.set(y, (counts.get(y) ?? 0) + 1);
  assert.ok([...counts.values()].every(count => count <= 2));
  const longEdge = edges.find(edge => edge.target === 'quote');
  assert.ok(routeEdge(mobile, longEdge, true, 0).x > Math.max(...[...mobile.positions.values()].map(({ x }) => x + nodeWidth)));
  for (const layout of [desktop, mobile]) {
    for (const edge of edges) assert.doesNotMatch(routeEdge(layout, edge, layout === mobile, 0).path, /undefined|NaN/);
  }
});

test('view rejects invalid ports and preview without a snapshot', async () => {
  for (const args of [['view', '--port', '65536'], ['extract', '--port', '4173'], ['view', '--preview', 'step.json']]) {
    let error = '';
    const code = await runCli(args, { stdout: () => assert.fail('unexpected output'), stderr: text => { error += text; } });
    assert.equal(code, 2);
    assert.match(error, /--port|--preview requires view with --snapshot/);
  }
});