import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractCatalog } from '../src/extract.ts';
import { encodeCatalogYaml, parseConfigYaml } from '../src/yaml.ts';

const config = { version: '0.1', namespace: 'sample', application: 'component:sample/client', defaults: { owner: 'group:sample/team', system: 'system:sample/product', lifecycle: 'production' }, include: ['**/*.tsx'], output: 'arch.catalog.yaml' };
const header = '// @arch component client website -- Client';
const extract = (text, settings = config) => extractCatalog([{ path: 'client.tsx', text }], settings);

for (const newline of ['\n', '\r\n']) test(`nested annotation context keeps exact fields and coordinates (${JSON.stringify(newline)})`, async () => {
  const source = ['\ufeff/**', ' * @arch component client website -- Client', ' * @arch external true', ' * @arch calls first', ' * @arch operation Get', ' * @arch request {"type":"A -- B","selectedFields":["Id"]}', ' * @arch response {"type":"Result","usedFields":["nested.Tier"]}', ' * @arch operation get', ' * @arch calls second', ' * @arch operation Get', ' * @arch reads state', ' * @arch categories ["Order -- Id"]', ' * @arch writes other', ' * @arch categories ["Item"]', ' */', 'const text = <div>@arch calls ignored</div>;'].join(newline);
  const [entity] = await extract(source);
  const byType = new Map(entity.spec.architecture.interactions.map(edge => [`${edge.type}:${edge.target}`, edge]));
  const first = byType.get('calls:api:sample/first');
  assert.equal(first.source.line, 4);
  assert.deepEqual(first.operations.map(operation => [operation.name, operation.source.line]), [['Get', 5], ['get', 8]]);
  assert.equal(first.operations[0].request.type, 'A -- B');
  assert.deepEqual(first.operations[0].response.usedFields, ['nested.Tier']);
  assert.equal(byType.get('calls:api:sample/second').operations[0].source.line, 10);
  assert.deepEqual(byType.get('reads:resource:sample/state').dataCategories, ['Order -- Id']);
  assert.deepEqual(byType.get('writes:resource:sample/other').dataCategories, ['Item']);
  assert.equal(await encodeCatalogYaml(await extract(source)), await encodeCatalogYaml(await extract(source)));
  assert.equal((await extract(newline + source.replace(/^\ufeff/, '')))[0].spec.architecture.source.line, 3);
});

for (const [tags, expected] of [
  [['operation Get'], /:2:.*after calls/], [['calls api', 'response {"type":"A"}'], /:3:.*current operation/],
  [['calls api', 'operation Get', 'request {"type":"A","type":"B"}'], /:4:.*unique keys/],
  [['calls api', 'operation Get', 'request {"type":'], /:4:.*Invalid request/],
  [['calls api', 'operation Get', 'response {"type":"R","usedFields":[]}'], /:4:.*unique nonempty/],
  [['calls api', 'operation Get', 'response {"type":"R","unknown":true}'], /:4:.*keys/],
  [['calls api', 'operation Get', 'response {"type":"R"}', 'response {"type":"R"}'], /:5:.*Repeated/],
  [['calls api', 'calls api'], /:3:.*Repeated relation/],
  [['sharesState state', 'categories ["Id"]'], /:3:.*current reads or writes/],
  [['calls api', ...Array.from({ length: 33 }, (_, index) => `operation Op${index}`)], /:35:.*32 operations/],
]) test(`rejects malformed annotation ${tags.at(-1)}`, async () => {
  await assert.rejects(extract([header, ...tags.map(tag => `// @arch ${tag}`)].join('\n')), expected);
});

test('F6 locates invalid JSON inside a long multiline request on CRLF', async () => {
  const fields = Array.from({ length: 60 }, (_, index) => `field${index}`);
  const body = JSON.stringify({ type: 'Draft', selectedFields: fields }, null, 2).split('\n');
  const header = ['/**', ' * @arch component client website -- Client', ' * @arch calls api', ' * @arch operation Get'];
  const source = payload => [...header, ` * @arch request ${payload[0]}`, ...payload.slice(1).map(line => ` * ${line}`), ' * @arch end', ' */', 'export function show() {}'].join('\r\n');
  const [entity] = await extract(source(body));
  assert.deepEqual(entity.spec.architecture.interactions[0].operations[0].request.selectedFields, fields);
  const index = body.findIndex(line => line.includes('field42'));
  const bad = body.map((line, position) => position === index ? line.replace('"field42"', 'unexpected') : line);
  await assert.rejects(extract(source(bad)), new RegExp(`client\\.tsx:${header.length + index + 1}: Invalid request JSON`));
});

test('native resource policy and config-owned API get actual locations without duplicate refs', async () => {
  const resource = { apiVersion: 'backstage.io/v1alpha1', kind: 'Resource', metadata: { name: 'selection', description: 'Selection state' }, spec: { owner: 'team', type: 'state', architecture: { external: true, storagePolicy: { access: [{ principal: 'group:sample/team', action: 'read', effect: 'allow', condition: 'Local session' }], retention: { mechanism: 'TTL', scope: 'selection', durationDays: 1 } } } } };
  const text = `${header}\n// @arch provides profile\nconst entry = 1;\n/**\n * @arch entity ${JSON.stringify(resource, null, 2).replaceAll('\n', '\n * ')}\n * @arch end\n */`;
  const api = { apiVersion: 'backstage.io/v1alpha1', kind: 'API', metadata: { name: 'profile', description: 'Profile API' }, spec: { type: 'openapi', owner: 'team', lifecycle: 'production', definition: 'openapi: 3.0.3' } };
  const settings = await parseConfigYaml(JSON.stringify({ ...config, entities: [api] }, null, 2));
  const entities = await extract(text, settings);
  const policy = entities.find(entity => entity.kind === 'Resource').spec.architecture.storagePolicy;
  assert.equal(policy.access[0].condition, 'Local session');
  assert.match(text.split('\n')[policy.access[0].source.line - 1], /\{/);
  assert.match(text.split('\n')[policy.retention.source.line - 1], /retention/);
  assert.ok(entities.find(entity => entity.kind === 'API').spec.architecture.source.line > 1);
  await assert.rejects(extract(text), /provided API/i);
  await assert.rejects(extract(`${text}\n/** @arch entity ${JSON.stringify(resource)} */`, settings), /client\.tsx:\d+: Duplicate entity/);
  await assert.rejects(extract(`${header}\nconst entry = 1;\n/** @arch entity {"kind":"Component"} */`), /client\.tsx:3: Invalid native entity/);
});