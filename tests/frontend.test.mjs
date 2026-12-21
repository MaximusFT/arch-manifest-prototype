import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frontendRoot, frontendRoots, frontendTree, pageBlocks, projectFrontend } from '../viewer/frontend.js';

test('frontend projection keeps namespaces, containment, original calls and every provider', () => {
  const ref = name => `component:${name}`;
  const node = (name, type, parent) => ({ ref: ref(name), kind: 'Component', type, parent: parent && ref(parent), children: [] });
  const components = [node('alpha/shell', 'website'), node('beta/shell', 'website'), node('alpha/mfe', 'microfrontend', 'alpha/shell'),
    node('alpha/page', 'page', 'alpha/mfe'), node('alpha/module', 'module', 'alpha/page'), node('alpha/peer', 'module', 'alpha/page'),
    node('beta/page', 'page'), node('beta/mfe', 'microfrontend', 'beta/shell'), node('beta/service', 'service'), node('beta/module', 'module', 'beta/service')];
  const nodes = new Map(components.map(entry => [entry.ref, entry]));
  for (const entry of components) nodes.get(entry.parent)?.children.push(entry.ref);
  const api = 'api:beta/search';
  const state = 'resource:beta/selection';
  const edge = (id, source, type, target) => ({ id, source: ref(source), type, target });
  const edges = [edge('call1', 'alpha/module', 'calls', api), edge('call2', 'alpha/peer', 'calls', api),
    edge('provider1', 'beta/service', 'provides', api), edge('provider2', 'beta/module', 'provides', api),
    edge('external', 'alpha/shell', 'hosts', ref('beta/mfe')), edge('internal', 'alpha/module', 'depends-on', ref('alpha/peer')),
    edge('state', 'alpha/module', 'shares-state', state)];
  const incident = new Map();
  for (const relation of edges.toReversed()) for (const endpoint of [relation.source, relation.target]) incident.set(endpoint, [...(incident.get(endpoint) ?? []), relation]);
  assert.deepEqual(frontendRoots(nodes).map(entry => entry.ref), ['component:alpha/shell', 'component:beta/shell', 'component:beta/page']);
  assert.equal(frontendRoot(ref('beta/module'), nodes), undefined);
  const collapsed = projectFrontend(ref('alpha/shell'), nodes, incident, new Set([ref('alpha/mfe')]));
  assert.deepEqual(collapsed.rows.map(({ node: entry }) => entry.ref), [ref('alpha/shell'), ref('alpha/mfe')]);
  assert.deepEqual(collapsed.edges.find(relation => relation.type === 'calls'), { source: ref('alpha/mfe'), target: api, type: 'calls', evidenceIds: ['call1', 'call2'] });
  assert.deepEqual(collapsed.edges.filter(relation => relation.type === 'provides').map(relation => relation.id), ['provider2', 'provider1']);
  assert.ok(collapsed.edges.includes(edges[4]));
  assert.ok(!collapsed.edges.some(relation => relation.source === relation.target));
  const expanded = projectFrontend(ref('alpha/shell'), nodes, incident, new Set());
  assert.deepEqual(expanded.edges.filter(relation => relation.type === 'calls').map(relation => relation.source), [ref('alpha/module'), ref('alpha/peer')]);
  assert.equal(pageBlocks(ref('alpha/page'), nodes, incident).length, 2);
  assert.deepEqual(pageBlocks(ref('beta/page'), nodes, incident), []);
});

test('custom component types inherit frontend context but nested pages own their own blocks', () => {
  const make = (name, type, parent, children) => ({ ref: `component:fixture/${name}`, kind: 'Component', type,
    parent: parent && `component:fixture/${parent}`, children: children.map(child => `component:fixture/${child}`) });
  const entries = [make('shell', 'website', undefined, ['main', 'server']), make('main', 'page', 'shell', ['form', 'nested']),
    make('form', 'form-domain', 'main', []), make('nested', 'page', 'main', ['summary']), make('summary', 'section', 'nested', []),
    make('server', 'service', 'shell', ['handler']), make('handler', 'module', 'server', [])];
  const nodes = new Map(entries.map(entry => [entry.ref, entry]));
  assert.equal(frontendRoot('component:fixture/form', nodes), 'component:fixture/shell');
  assert.equal(frontendRoot('component:fixture/handler', nodes), undefined);
  assert.deepEqual(frontendTree('component:fixture/shell', nodes).rows.map(row => row.node.type), ['website', 'page', 'form-domain', 'page', 'section']);
  assert.deepEqual(pageBlocks('component:fixture/main', nodes, new Map()).map(item => item.node.type), ['form-domain']);
});