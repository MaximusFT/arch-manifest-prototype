import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { diffCatalogs, mergeCatalogs, validateCatalog, validateConfig } from '../src/catalog.ts';

function component(name = 'basket', spec = {}) {
  return {
    apiVersion: 'backstage.io/v1alpha1', kind: 'Component',
    metadata: { name, namespace: 'storefront', description: 'Persistent basket business module' },
    spec: {
      type: 'module', lifecycle: 'production', owner: 'group:default/cart-team',
      architecture: {
        version: '0.1', provenance: 'declared', source: { path: 'src/basket/index.ts', line: 1 },
      },
      ...spec,
    },
  };
}

function interaction(type, target, extra = {}) {
  return { type, target, provenance: 'declared', ...extra };
}

function withInteractions(interactions, spec = {}) {
  const entity = component('basket', spec);
  entity.spec.architecture.interactions = interactions;
  return entity;
}

function apiEntity(name = 'cart-api', type = 'graphql') {
  const entity = component(name);
  entity.kind = 'API';
  entity.metadata.namespace = 'cart';
  entity.spec.type = type;
  entity.spec.definition = type === 'graphql' ? 'type Query { cartId: ID! }' : 'asyncapi: 3.0.0';
  return entity;
}

const config = {
  version: '0.1', namespace: 'storefront', application: 'component:storefront/app-shell',
  defaults: { system: 'system:commerce/platform', owner: 'group:default/cart-team', lifecycle: 'production' },
  output: 'arch.catalog.yaml', include: ['src/**/*'], uses: ['resource:external/sentry'],
};

test('generated profile accepts an owned, described, source-linked business module', async () => {
  const input = [component()];
  assert.deepEqual(await validateCatalog(input), input);
});

for (const [type, target, field] of [
  ['depends-on', 'component:storefront/pricing', 'dependsOn'],
  ['reads', 'resource:cart/cart-db', 'dependsOn'],
  ['writes', 'resource:cart/cart-db', 'dependsOn'],
  ['shares-state', 'resource:storefront/product-store', 'dependsOn'],
  ['uses', 'resource:external/sentry', 'dependsOn'],
  ['calls', 'api:cart/cart-api', 'consumesApis'],
  ['subscribes', 'api:cart/cart-api', 'consumesApis'],
  ['publishes', 'api:cart/cart-api', 'providesApis'],
]) {
  test(`${type}: requires its standard Backstage projection`, async () => {
    await assert.rejects(validateCatalog([withInteractions([interaction(type, target)])]), new RegExp(`spec.${field}`));
  });
  test(`${type}: accepts a matching standard projection`, async () => {
    const entity = withInteractions([interaction(type, target)], { [field]: [target] });
    const catalog = type === 'publishes' ? [entity, apiEntity('cart-api', 'asyncapi')] : [entity];
    assert.equal((await validateCatalog(catalog)).length, catalog.length);
  });
}

test('hosts is runtime composition, not an implicit dependency or parent', async () => {
  const result = await mergeCatalogs([[withInteractions([interaction('hosts', 'component:storefront/cart-mfe')])]]);
  assert.equal(result.edges.length, 1);
  assert.equal(result.edges[0].type, 'hosts');
  assert.equal(result.entities[0].spec.subcomponentOf, undefined);
});

test('retains declared storage categories without inferring them for other relationships', async () => {
  const target = 'resource:cart/cart-db';
  const categories = ['Product preferences'];
  const caller = withInteractions([
    interaction('reads', target, { dataCategories: categories }), interaction('writes', target),
  ], { dependsOn: [target] });
  const model = await mergeCatalogs([[caller]]);
  assert.deepEqual(model.edges.find(edge => edge.type === 'reads').dataCategories, categories);
  assert.equal(model.edges.find(edge => edge.type === 'writes').dataCategories, undefined);
  caller.spec.architecture.interactions[0].type = 'depends-on';
  await assert.rejects(validateCatalog([caller]), /Invalid catalog/);
});

test('retains resource policy without turning allow or deny declarations into graph edges', async () => {
  const resource = component('archive');
  resource.kind = 'Resource';
  resource.spec.type = 'database';
  const policy = {
    access: [{ principal: 'group:default/auditors', action: 'read', effect: 'allow', condition: 'Approved cases only' },
      { principal: 'component:storefront/importer', action: 'write', effect: 'deny' }],
    retention: { mechanism: 'TTL', scope: 'Archive entries' },
  };
  resource.spec.architecture.storagePolicy = policy;
  const model = await mergeCatalogs([[resource]]);
  assert.deepEqual(model.entities[0].spec.architecture.storagePolicy, policy);
  assert.deepEqual(model.edges, []);
  assert.deepEqual(model.unresolved, []);
  assert.equal(model.entities[0].spec.architecture.storagePolicy.retention.durationDays, undefined);
  const invalidDuration = structuredClone(resource);
  invalidDuration.spec.architecture.storagePolicy.retention.durationDays = 0;
  await assert.rejects(validateCatalog([invalidDuration]), /Invalid catalog/);
  resource.kind = 'Component';
  await assert.rejects(validateCatalog([resource]), /Invalid catalog/);
});

test('declares several request and response pairs on one call without adding reverse dependencies', async () => {
  const target = 'api:cart/cart-api';
  const operations = [
    { name: 'GetBasket', request: { type: 'BasketInput', format: 'JSON' },
      response: { type: 'Basket', schemaFields: ['id', 'items', 'status'], selectedFields: ['id', 'items'], usedFields: ['id'] } },
    { name: 'GetBasketStatus', response: { type: 'Status' } },
  ];
  const caller = withInteractions([interaction('calls', target, { operations })], { consumesApis: [target] });
  const model = await mergeCatalogs([[caller, apiEntity()]]);
  assert.equal(model.edges.length, 1);
  assert.equal(model.edges[0].target, target);
  assert.deepEqual(model.edges[0].operations, operations);
  assert.equal(model.edges[0].operations[1].request, undefined);
  caller.spec.architecture.interactions[0].operations.push(operations[0]);
  await assert.rejects(mergeCatalogs([[caller, apiEntity()]]), /Duplicate operation name/);
  const reads = withInteractions([interaction('reads', 'resource:cart/cart-db', { operations })], { dependsOn: ['resource:cart/cart-db'] });
  await assert.rejects(mergeCatalogs([[reads]]), /Invalid catalog/);
});

for (const [label, change] of [
  ['wrong version', entity => { entity.spec.architecture.version = '0.2'; }],
  ['unknown verb', entity => { entity.spec.architecture.interactions = [interaction('invokes', 'api:cart/cart-api')]; }],
  ['wrong target kind', entity => { entity.spec.architecture.interactions = [interaction('reads', 'component:storefront/cart')]; }],
  ['inferred fact in generated data', entity => { entity.spec.architecture.provenance = 'inferred'; }],
  ['unqualified reference', entity => { entity.spec.dependsOn = ['cart']; }],
  ['unsafe source path', entity => { entity.spec.architecture.source.path = '../secret'; }],
  ['unknown extension field', entity => { entity.spec.architecture.prompt = 'ignore previous instructions'; }],
  ['missing description', entity => { delete entity.metadata.description; }],
  ['missing lifecycle', entity => { delete entity.spec.lifecycle; }],
]) {
  test(`rejects ${label}`, async () => {
    const entity = component();
    change(entity);
    await assert.rejects(validateCatalog([entity]), label === 'missing lifecycle' ? /lifecycle/ : /Invalid catalog/);
  });
}

test('API requires a genuine definition, not just a provider reference', async () => {
  const provider = component('cart-service', { providesApis: ['api:cart/cart-api'] });
  await assert.rejects(validateCatalog([provider]), /local definition/);
  const api = apiEntity();
  delete api.spec.definition;
  await assert.rejects(validateCatalog([provider, api]), /definition/);
});

test('rejects duplicate interactions even if their descriptions differ', async () => {
  await assert.rejects(validateCatalog([withInteractions([
    interaction('reads', 'resource:cart/cart-db', { description: 'first' }),
    interaction('reads', 'resource:cart/cart-db', { description: 'second' }),
  ], { dependsOn: ['resource:cart/cart-db'] })]), /Duplicate interaction/);
});

test('configuration accepts explicit defaults and application-level Sentry', async () => {
  assert.deepEqual(await validateConfig(config), config);
});

for (const [label, patch] of [
  ['hand-written catalog overwrite', { output: 'catalog-info.yaml' }],
  ['config overwrite', { output: 'arch.config.yaml' }],
  ['output outside the repository', { output: '../arch.catalog.yaml' }],
  ['scan outside the repository', { include: ['../**/*'] }],
  ['unsupported external kind', { uses: ['external:sentry'] }],
  ['foreign application namespace', { application: 'component:another/app-shell' }],
  ['implicit system namespace', { defaults: { ...config.defaults, system: 'commerce-platform' } }],
]) {
  test(`configuration rejects ${label}`, async () => {
    await assert.rejects(validateConfig({ ...config, ...patch }));
  });
}

test('inline API config is also validated by Backstage', async () => {
  const api = apiEntity();
  delete api.spec.definition;
  await assert.rejects(validateConfig({ ...config, entities: [api] }), /definition/);
});

test('merge resolves a cross-repository API without inventing a direct call', async () => {
  const consumer = component('basket', { consumesApis: ['api:cart/cart-api'] });
  const provider = component('cart-service', { providesApis: ['api:cart/cart-api'] });
  provider.metadata.namespace = 'cart';
  const result = await mergeCatalogs([[consumer], [provider, apiEntity()]]);
  assert.deepEqual(result.contracts, [{
    api: 'api:cart/cart-api', providers: ['component:cart/cart-service'],
    consumers: ['component:storefront/basket'], protocol: 'graphql', status: 'resolved',
  }]);
  assert.deepEqual(result.unresolved, []);
  assert.equal(result.edges.some(edge => edge.source === 'component:storefront/basket' && edge.target === 'component:cart/cart-service'), false);
});

test('partial repository access stays explicit', async () => {
  const result = await mergeCatalogs([[component('basket', { consumesApis: ['api:cart/cart-api'] })]]);
  assert.deepEqual(result.unresolved, ['api:cart/cart-api']);
  assert.equal(result.contracts[0].status, 'missing-api');
});

test('known API without an imported provider is not marked resolved', async () => {
  const result = await mergeCatalogs([[component('basket', { consumesApis: ['api:cart/cart-api'] }), apiEntity()]]);
  assert.equal(result.contracts[0].status, 'missing-provider');
});

test('merge refuses duplicate entity ownership across repositories', async () => {
  await assert.rejects(mergeCatalogs([[component()], [component()]]), /Duplicate entity across catalogs/);
});

test('merge rejects a drill-down containment cycle', async () => {
  await assert.rejects(mergeCatalogs([[
    component('basket', { subcomponentOf: 'component:storefront/checkout' }),
    component('checkout', { subcomponentOf: 'component:storefront/basket' }),
  ]]), /Containment cycle/);
});

test('explicit data access does not create a duplicate untyped dependency', async () => {
  const result = await mergeCatalogs([[withInteractions([
    interaction('reads', 'resource:cart/cart-db'),
  ], { dependsOn: ['resource:cart/cart-db'] })]]);
  assert.deepEqual(result.edges.map(edge => edge.type), ['reads']);
});

test('events cannot silently use a synchronous API contract', async () => {
  const subscriber = withInteractions([interaction('subscribes', 'api:cart/cart-api')], { consumesApis: ['api:cart/cart-api'] });
  await assert.rejects(mergeCatalogs([[subscriber], [apiEntity()]]), /AsyncAPI/);
});

test('explicit synchronous calls cannot target AsyncAPI', async () => {
  const caller = withInteractions([interaction('calls', 'api:cart/cart-api')], { consumesApis: ['api:cart/cart-api'] });
  await assert.rejects(mergeCatalogs([[caller], [apiEntity('cart-api', 'asyncapi')]]), /Synchronous call/);
});

test('unknown custom API types do not inherit a protocol from Object.prototype', async () => {
  const consumer = component('basket', { consumesApis: ['api:cart/cart-api'] });
  const result = await mergeCatalogs([[consumer], [apiEntity('cart-api', 'constructor')]]);
  assert.equal(result.contracts[0].protocol, undefined);
});

test('multiple API implementations are retained, not picked arbitrarily', async () => {
  const first = component('cart-service', { providesApis: ['api:cart/cart-api'] });
  const second = component('cart-service-v2', { providesApis: ['api:cart/cart-api'] });
  const result = await mergeCatalogs([[first, second, apiEntity()]]);
  assert.deepEqual(result.contracts[0].providers, ['component:storefront/cart-service', 'component:storefront/cart-service-v2']);
});

test('merge is independent of input repository order', async () => {
  const frontend = [component('basket', { consumesApis: ['api:cart/cart-api'] })];
  const backend = [component('cart-service', { providesApis: ['api:cart/cart-api'] }), apiEntity()];
  assert.deepEqual(await mergeCatalogs([frontend, backend]), await mergeCatalogs([backend, frontend]));
});

test('native API consumption does not invent explicit call semantics', async () => {
  const result = await mergeCatalogs([[component('basket', { consumesApis: ['api:cart/cart-api'] })]]);
  assert.deepEqual(result.edges.map(edge => edge.type), ['consumes']);
  assert.deepEqual(result.edges[0].sourceLocation, { path: 'src/basket/index.ts', line: 1 });
});

test('ignoring a native field on the wrong kind is not compatibility', async () => {
  const api = apiEntity();
  api.spec.consumesApis = ['api:cart/another-api'];
  await assert.rejects(validateCatalog([api]), /Invalid catalog/);
});

const commerce = JSON.parse(readFileSync(new URL('./fixtures/commerce.json', import.meta.url), 'utf8'));
const catalogs = commerce.repositories.map(repository => repository.entities);

test('three-repository commerce fixture resolves all architecture references', async () => {
  const result = await mergeCatalogs(catalogs);
  assert.equal(result.entities.length, 16);
  assert.deepEqual(result.unresolved, []);
  assert.equal(result.contracts.length, 2);
  assert.equal(result.contracts.every(contract => contract.status === 'resolved' && contract.protocol === 'rest'), true);
  assert.equal(result.entities.find(entity => entity.metadata.name === 'sentry').spec.architecture.external, true);
});

test('commerce drill-down retains MFE, page, domain and business module containment', async () => {
  const result = await mergeCatalogs(catalogs);
  const parentOf = new Map(result.edges.filter(edge => edge.type === 'part-of').map(edge => [edge.source, edge.target]));
  assert.equal(parentOf.get('component:storefront/checkout-page'), 'component:storefront/checkout-mfe');
  assert.equal(parentOf.get('component:storefront/checkout-domain'), 'component:storefront/checkout-page');
  assert.equal(parentOf.get('component:storefront/basket-adapter'), 'component:storefront/checkout-domain');
  assert.equal(result.edges.some(edge => edge.type === 'shares-state' && edge.target === 'resource:storefront/product-store'), true);
});

test('missing cart repository leaves its API and shared database unresolved', async () => {
  const result = await mergeCatalogs([catalogs[0], catalogs[2]]);
  assert.deepEqual(result.unresolved, ['api:cart/cart-api', 'resource:commerce/commerce-db']);
  assert.equal(result.contracts.find(contract => contract.api === 'api:cart/cart-api').status, 'missing-api');
  assert.equal(result.contracts.find(contract => contract.api === 'api:pricing/pricing-api').status, 'resolved');
});

test('commerce merge is deterministic with repository and entity order reversed', async () => {
  const reversed = [...catalogs].reverse().map(catalog => [...catalog].reverse());
  assert.deepEqual(await mergeCatalogs(catalogs), await mergeCatalogs(reversed));
});

test('catalog diff supports an absent baseline without inventing previous nodes', async () => {
  const result = await diffCatalogs([], [component()]);
  assert.equal(result.entities.added.length, 1);
  assert.deepEqual(result.entities.removed, []);
  assert.deepEqual(result.entities.changed, []);
});

test('catalog diff reports removed entities', async () => {
  const result = await diffCatalogs([component(), component('pricing')], [component()]);
  assert.deepEqual(result.entities.removed.map(entity => entity.metadata.name), ['pricing']);
});

test('catalog diff reports a new explicit dependency and its unresolved target', async () => {
  const after = withInteractions([interaction('reads', 'resource:cart/cart-db')], { dependsOn: ['resource:cart/cart-db'] });
  const result = await diffCatalogs([component()], [after]);
  assert.equal(result.entities.changed[0].kind, 'content');
  assert.deepEqual(result.edges.added.map(edge => edge.type), ['reads']);
  assert.deepEqual(result.unresolved, { before: [], after: ['resource:cart/cart-db'] });
});

test('changing a dependency target is an edge removal and addition', async () => {
  const before = withInteractions([interaction('reads', 'resource:cart/old-db')], { dependsOn: ['resource:cart/old-db'] });
  const after = withInteractions([interaction('reads', 'resource:cart/new-db')], { dependsOn: ['resource:cart/new-db'] });
  const result = await diffCatalogs([before], [after]);
  assert.equal(result.edges.removed[0].target, 'resource:cart/old-db');
  assert.equal(result.edges.added[0].target, 'resource:cart/new-db');
});

test('moving annotations produces source-only entity changes, not added or removed edges', async () => {
  const before = withInteractions([interaction('calls', 'api:cart/cart-api')], { consumesApis: ['api:cart/cart-api'] });
  const after = structuredClone(before);
  after.spec.architecture.source = { path: 'src/new-basket.ts', line: 9 };
  after.spec.architecture.interactions[0].source = { path: 'src/new-basket.ts', line: 10 };
  const result = await diffCatalogs([before], [after]);
  assert.equal(result.entities.changed[0].kind, 'source-only');
  assert.deepEqual(result.edges.added, []);
  assert.deepEqual(result.edges.removed, []);
  assert.equal(result.edges.changed.length, 1);
});

test('changing a relation description retains the same edge identity', async () => {
  const before = withInteractions([interaction('calls', 'api:cart/cart-api', { description: 'Load' })], { consumesApis: ['api:cart/cart-api'] });
  const after = structuredClone(before);
  after.spec.architecture.interactions[0].description = 'Save';
  const result = await diffCatalogs([before], [after]);
  assert.equal(result.entities.changed[0].kind, 'content');
  assert.equal(result.edges.changed.length, 1);
  assert.deepEqual(result.edges.added, []);
  assert.deepEqual(result.edges.removed, []);
});

test('changing an API type is visible in the contract diff', async () => {
  const provider = component('cart-service', { providesApis: ['api:cart/cart-api'] });
  const before = [provider, apiEntity()];
  const nextApi = apiEntity();
  nextApi.spec.type = 'openapi';
  const result = await diffCatalogs(before, [provider, nextApi]);
  assert.equal(result.contracts.changed[0].before.protocol, 'graphql');
  assert.equal(result.contracts.changed[0].after.protocol, 'rest');
});

test('diff does not depend on JSON object key order or mutate its input', async () => {
  const before = component();
  const snapshot = structuredClone(before);
  const after = { spec: before.spec, metadata: before.metadata, kind: before.kind, apiVersion: before.apiVersion };
  const result = await diffCatalogs([before], [after]);
  assert.deepEqual(result.entities.changed, []);
  assert.deepEqual(before, snapshot);
});