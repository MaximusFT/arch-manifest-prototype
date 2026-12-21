import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateLoad } from '../scripts/generate-explorer-load.mjs';
import { mergeCatalogs } from '../src/catalog.ts';
import { parseCatalogYaml } from '../src/yaml.ts';

test('load fixture is deterministic, valid, fully resolved and has the specified topology', async () => {
  const first = await generateLoad();
  assert.equal(first.yaml, (await generateLoad()).yaml);
  const { entities, edges, unresolved } = await mergeCatalogs([await parseCatalogYaml(first.yaml)]);
  for (const [kind, type, count] of [['Component', 'service', 100], ['Component', 'microfrontend', 20], ['API', undefined, 300], ['API', 'asyncapi', 100], ['Resource', undefined, 50]]) {
    assert.equal(entities.filter(entity => entity.kind === kind && (!type || entity.spec.type === type)).length, count);
  }
  assert.ok(edges.length >= 2000);
  assert.equal(new Set(edges.map(edge => JSON.stringify([edge.source, edge.type, edge.target]))).size, edges.length);
  assert.deepEqual(unresolved, []);
  assert.ok(edges.filter(edge => edge.type === 'calls' && edge.target === 'api:load/http-000').length > 100);
  assert.ok(edges.some(edge => edge.source === 'component:load/service-099' && edge.target === 'component:load/service-000' && edge.type === 'depends-on'));
  const lines = first.yaml.split('\n');
  for (const entity of entities) assert.equal(lines[entity.spec.architecture.source.line - 1].trim(), `name: ${entity.metadata.name}`);
});