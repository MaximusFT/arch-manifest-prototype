import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { edgeId, loadSnapshot } from '../src/snapshot.ts';
import { querySnapshot } from '../src/queries.ts';
import { startViewer } from '../src/view.ts';
import { serveMcp } from '../src/mcp.ts';
import { encodeCatalogYaml } from '../src/yaml.ts';

const fixture = JSON.parse(await readFile(new URL('./fixtures/commerce.json', import.meta.url), 'utf8'));

test('snapshot verifies catalog bytes and resolves scenario steps to stable declared edges', async context => {
  const root = await mkdtemp(join(tmpdir(), 'arch-snapshot-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const manifest = join(root, 'snapshot.json');
  const inputs = await Promise.all(fixture.repositories.map(async ({ entities }, index) => {
    const text = await encodeCatalogYaml(entities);
    const file = `input-${index}.yaml`;
    await writeFile(join(root, file), text);
    return { file, repository: `repo-${index}`, revision: 'a'.repeat(40), workingTree: true, sha256: createHash('sha256').update(text).digest('hex') };
  }));
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs }));
  const original = await loadSnapshot(manifest);
  const edge = [...original.edges.values()].find(candidate => candidate.type === 'calls');
  const key = { source: edge.source, type: edge.type, target: edge.target };
  const scenarios = [{ id: 'basket', title: 'Basket lookup', scope: edge.source, steps: [{ title: 'Request basket', edge: key }] }];
  const { edge: detailEdge, ...details } = {
    edge: key, operation: 'Get basket', input: 'Basket ID', output: 'Basket record', missing: 'Provider-owned schema',
    sources: [{ label: 'Client', repository: 'example/basket', revision: 'a'.repeat(40), path: 'src/basket.ts', line: 1 }],
  };
  const edgeDetails = [{ edge: detailEdge, ...details }];
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs, scenarios, edgeDetails }));
  const snapshot = await loadSnapshot(manifest);
  assert.notEqual(snapshot.id, original.id);
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs, scenarios }));
  assert.notEqual((await loadSnapshot(manifest)).id, snapshot.id);
  assert.deepEqual(snapshot.edges.get(edgeId(key)), edge);
  const scenario = querySnapshot(snapshot, 'get_scenario', { id: 'basket' });
  assert.equal(scenario.steps[0].edge.id, edgeId(key));
  assert.equal(scenario.steps[0].edge.revision, 'a'.repeat(40));
  assert.deepEqual(JSON.parse(JSON.stringify(scenario.steps[0].edge.consumerDetails)), details);
  const path = querySnapshot(snapshot, 'trace_path', { from: edge.source, to: edge.target });
  assert.equal(path.steps[0].edgeId, edgeId(key));
  assert.equal(querySnapshot(snapshot, 'run_checks', {}).status, 'pass');
  assert.throws(() => querySnapshot(snapshot, 'trace_path', { from: edge.source, to: edge.target, maxDepth: 25 }), /invalid arguments/);
  const { server, url } = await startViewer([], 0, snapshot);
  context.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const endpoint = `${url}/api/query?${new URLSearchParams({ tool: 'get_scenario', args: '{"id":"basket"}' })}`;
  assert.deepEqual(await (await fetch(endpoint)).json(), scenario);
  const viewer = await (await fetch(`${url}/api/catalog`)).json();
  assert.equal(viewer.preview, undefined);
  assert.deepEqual(viewer.edges.find(candidate => candidate.id === edgeId(key)).consumerDetails, details);
  assert.equal((await fetch(`${url}/api/query?tool=read_file`)).status, 400);
  const preview = { snapshotId: snapshot.id, edgeId: edgeId(key), title: 'Basket enrichment', input: 'Basket ID', decision: 'Eligible for enrichment',
    branches: [{ title: 'Read', outcome: 'Enriched basket' }, { title: 'Skip', outcome: 'Stored basket' }], output: 'Basket',
    proposal: 'Remove enrichment', proposedPath: 'Return the stored basket', fields: [{ name: 'items', current: 'Stored basket', proposed: 'Unchanged' }],
    consumer: 'The header reads only the basket ID', consumerSource: `https://github.com/example/basket/blob/${'a'.repeat(40)}/src/query.graphql#L1`,
    caveat: 'Other consumers were not checked' };
  await assert.rejects(startViewer([], 0, snapshot, false, { ...preview, snapshotId: original.id }), /must match a declared edge/);
  await assert.rejects(startViewer([], 0, snapshot, false, { ...preview, edgeId: edgeId({ ...key, type: 'reads' }) }), /must match a declared edge/);
  await assert.rejects(startViewer([], 0, snapshot, false, { ...preview, consumerSource: 'https://other.example/query' }), /must match a declared edge/);
  const experiment = await startViewer([], 0, snapshot, false, preview);
  context.after(() => new Promise(resolve => experiment.server.close(resolve)));
  const { preview: rendered, ...unchanged } = await (await fetch(`${experiment.url}/api/catalog`)).json();
  assert.deepEqual(rendered, preview);
  assert.deepEqual(unchanged, viewer);
  const request = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
  const messages = [
    request(0, 'tools/list'),
    request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }),
    request(undefined, 'notifications/initialized'),
    request(2, 'tools/list'),
    request(3, 'tools/call', { name: 'get_scenario', arguments: { id: 'basket' } }),
    request(4, 'tools/call', { name: 'read_file' }),
    'a'.repeat(8193),
    request(5, 'ping'),
  ].join('\n') + '\n';
  const responses = [];
  await serveMcp(snapshot, [Buffer.from(messages.slice(0, 18)), Buffer.from(messages.slice(18))], chunk => responses.push(JSON.parse(chunk)));
  assert.deepEqual(responses.map(response => response.id), [0, 1, 2, 3, 4, null, 5]);
  assert.equal(responses[0].error.code, -32002);
  assert.equal(responses[1].result.protocolVersion, '2025-06-18');
  assert.ok(responses[2].result.tools.every(tool => tool.annotations.readOnlyHint));
  assert.deepEqual(JSON.parse(responses[3].result.content[0].text), scenario);
  assert.equal(responses[4].result.isError, true);
  assert.match(responses[5].error.message, /exceeds/);
  assert.deepEqual(responses[6].result, {});
  const rules = [
    { id: 'confirmed', reason: 'Fixture policy', forbid: key },
    { id: 'allowed', reason: 'Fixture policy', forbid: { ...key, type: 'writes' } },
    { id: 'incomplete', reason: 'Fixture policy', forbid: { ...key, target: 'api:unavailable/outside' } },
  ];
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs, scenarios, rules }));
  const checked = querySnapshot(await loadSnapshot(manifest), 'run_checks', {});
  assert.equal(checked.status, 'fail');
  assert.deepEqual(checked.rules.map(({ id, status }) => [id, status]), [['allowed', 'pass'], ['confirmed', 'fail'], ['incomplete', 'unknown']]);
  assert.equal(checked.rules[1].edge.id, edgeId(key));
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs: [...inputs].reverse(), scenarios, edgeDetails }));
  assert.equal((await loadSnapshot(manifest)).id, snapshot.id);
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs, edgeDetails: [{ ...edgeDetails[0], edge: { ...key, type: 'reads' } }] }));
  await assert.rejects(loadSnapshot(manifest), /Unknown declared edge in edgeDetails/);
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs, scenarios: [{ ...scenarios[0], steps: [{ title: 'Bad edge', edge: { ...key, type: 'reads' } }] }] }));
  await assert.rejects(loadSnapshot(manifest), /Unknown declared edge/);
  await writeFile(manifest, JSON.stringify({ version: '0.1', inputs, scenarios }));
  await writeFile(join(root, inputs[0].file), 'changed');
  await assert.rejects(loadSnapshot(manifest), /Snapshot checksum mismatch/);
});