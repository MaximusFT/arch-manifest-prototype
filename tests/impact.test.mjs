import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldFinding, impact } from '../viewer/impact.js';

test('type-only messages still require verification on either side of the operation', () => {
  for (const direction of ['request', 'response']) {
    const operation = { name: 'Lookup', [direction]: { type: 'Customer', format: 'JSON' } };
    const query = { operation: 'Lookup', direction, field: 'tier' };
    assert.equal(fieldFinding({ operations: [operation] }, query), 'details-unknown');
    operation[direction].selectedFields = ['tier'];
    assert.equal(fieldFinding({ operations: [operation] }, query), 'selected-unknown');
  }
});

test('field impact uses exact contract, operation, direction and path without counting dependencies as usage', () => {
  const api = 'api:example/profile';
  const edge = (source, type, target, operations) => ({ id: `${source}|${type}|${target}`, source, type, target, operations });
  const relation = (source, response, name = 'Read', target = api) => edge(source, 'calls', target, [{ name, request: { usedFields: ['tier'] }, response }]);
  const edges = [relation('used', { usedFields: ['tier'] }), relation('selected', { selectedFields: ['tier'], usedFields: ['name'] }),
    relation('unknown', { selectedFields: ['tier'] }), relation('schema', { schemaFields: ['tier'] }), edge('unspecified', 'calls', api),
    relation('different-op', { usedFields: ['tier'] }, 'Write'), relation('nested', { usedFields: ['profile.tier'] }),
    relation('case', { usedFields: ['Tier'] }), relation('different-api', { usedFields: ['tier'] }, 'Read', 'api:other/profile'),
    edge('left', 'depends-on', 'used'), edge('right', 'uses', 'used'), edge('diamond', 'depends-on', 'left'), edge('diamond', 'depends-on', 'right'),
    edge('used', 'depends-on', 'diamond'), edge('parent', 'part-of', 'used')];
  const incident = new Map();
  for (const item of edges) for (const ref of [item.source, item.target]) incident.set(ref, [...(incident.get(ref) ?? []), item]);
  const nodes = new Map([['used', { ref: 'used', owner: 'group:example/ui', parent: 'page' }], ['page', { ref: 'page', type: 'page' }]]);
  const subject = { ref: api, operation: 'Read', direction: 'response', field: 'tier' };
  const shallow = impact(subject, nodes, incident);
  assert.deepEqual(shallow.findings.map(item => [item.ref, item.status]), [['schema', 'schema-only'], ['selected', 'selected-not-used'], ['unknown', 'selected-unknown'], ['unspecified', 'details-unknown'], ['used', 'used']]);
  assert.deepEqual(shallow.consumers.map(item => item.ref), ['used', 'left', 'right']);
  assert.equal(shallow.truncated, 1);
  assert.equal(shallow.consumers[0].page, 'page');
  const all = impact(subject, nodes, incident, Infinity);
  assert.equal(all.consumers.length, 4);
  assert.equal(all.consumers.at(-1).alternatives, true);
  assert.deepEqual(all.consumers.at(-1).path.map(item => item.source), ['diamond', 'left', 'used']);
});

test('provision and event paths retain both declarations and flag multiple providers', () => {
  const edge = (id, source, type, target) => ({ id, source, type, target });
  const edges = [edge('emit', 'sender', 'publishes', 'api:example/event'), edge('other', 'second', 'publishes', 'api:example/event'),
    edge('subscribe', 'worker', 'subscribes', 'api:example/event'), edge('use', 'shell', 'hosts', 'worker')];
  const incident = new Map();
  for (const item of edges) for (const ref of [item.source, item.target]) incident.set(ref, [...(incident.get(ref) ?? []), item]);
  const { consumers } = impact({ ref: 'sender' }, new Map(), incident);
  assert.deepEqual(consumers.map(item => [item.ref, item.level, item.ambiguous, item.path.map(edge => edge.id)]), [
    ['worker', 1, true, ['subscribe', 'emit']], ['shell', 2, true, ['use', 'subscribe', 'emit']],
  ]);
});
