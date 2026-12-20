import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { get } from 'node:http';
import { test } from 'node:test';
import { runCli } from '../src/cli.ts';
import { startViewer } from '../src/view.ts';
import { layoutGraph, nodeWidth, routeEdge } from '../viewer/layout.js';
import { registerTools } from '../viewer/webmcp.js';

const commerce = JSON.parse(await readFile(new URL('./fixtures/commerce.json', import.meta.url), 'utf8'));
const catalogs = commerce.repositories.map(repository => repository.entities);

test('view serves a read-only validated model on loopback', async context => {
  const { server, url } = await startViewer(catalogs, 0);
  context.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  assert.equal(server.address().address, '127.0.0.1');
  assert.match(await (await fetch(url)).text(), /id="graph"[\s\S]*id="inspector"/);
  for (const asset of ['style.css', 'app.js', 'layout.js', 'webmcp.js']) {
    assert.equal((await fetch(`${url}/${asset}`)).status, 200, asset);
  }
  const response = await fetch(`${url}/api/catalog`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const model = await response.json();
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

test('view rejects invalid ports and a missing input catalog', async () => {
  for (const args of [['view', '--port', '65536'], ['extract', '--port', '4173'], ['view']]) {
    let error = '';
    const code = await runCli(args, { stdout: () => assert.fail('unexpected output'), stderr: text => { error += text; } });
    assert.equal(code, 2);
    assert.match(error, /--port|requires at least one catalog/);
  }
});