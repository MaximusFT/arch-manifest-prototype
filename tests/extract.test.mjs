import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { extractCatalog, extractRepository } from '../src/extract.ts';
import { createLinkFixture } from './fixtures/links.mjs';

const config = {
  version: '0.1', namespace: 'storefront', application: 'component:storefront/basket',
  defaults: { system: 'system:commerce/platform', owner: 'group:default/cart-team', lifecycle: 'production' },
  output: 'arch.catalog.yaml', include: ['src/**/*'],
};

test('extracts a real JSDoc declaration with normalized API reference and exact source line', async () => {
  const text = '/**\n * @arch component Basket module -- Persistent basket\n * @arch calls api:cart/cart-api -- Load basket\n */\nexport const basket = {};';
  const result = await extractCatalog([{ path: 'src/basket.ts', text }], config);
  assert.equal(result[0].metadata.name, 'basket');
  assert.deepEqual(result[0].spec.consumesApis, ['api:cart/cart-api']);
  assert.deepEqual(result[0].spec.architecture.source, { path: 'src/basket.ts', line: 2 });
  assert.deepEqual(result[0].spec.architecture.interactions[0].source, { path: 'src/basket.ts', line: 3 });
});

test('does not extract tags in strings, regex, templates or JSX text', async () => {
  const text = [
    '// @arch component basket module -- Real basket',
    'const quoted = "// @arch component fake module -- Fake";',
    'const template = `/* @arch component fake module -- Fake */`;',
    'const regex = /[/*] @arch component fake module -- Fake/;',
    'const jsx = <div> // @arch component fake module -- Fake </div>;',
  ].join('\n');
  const result = await extractCatalog([{ path: 'src/basket.tsx', text }], config);
  assert.deepEqual(result.map(entity => entity.metadata.name), ['basket']);
});

const declaration = '// @arch component basket module -- Persistent basket';
const inlineApi = {
  apiVersion: 'backstage.io/v1alpha1', kind: 'API',
  metadata: { name: 'cart-api', namespace: 'cart', description: 'Persistent cart contract' },
  spec: { type: 'graphql', owner: 'group:default/cart-team', lifecycle: 'production', definition: 'type Query { cartId: ID! }' },
};

for (const extension of ['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs']) {
  test(`extracts an EOF-only declaration in .${extension}`, async () => {
    const result = await extractCatalog([{ path: `src/basket.${extension}`, text: declaration }], config);
    assert.equal(result[0].metadata.name, 'basket');
  });
}

test('preserves exact one-based source lines with CRLF and non-ASCII descriptions', async () => {
  const text = ['/**', ' * @arch component basket module -- \u041a\u043e\u0448\u0438\u043a', ' * @arch reads resource:cart/cart-db -- Read state', ' */', 'export const basket = {};'].join('\r\n');
  const result = await extractCatalog([{ path: 'src/basket.ts', text }], config);
  assert.equal(result[0].metadata.description, '\u041a\u043e\u0448\u0438\u043a');
  assert.equal(result[0].spec.architecture.interactions[0].source.line, 3);
});

test('combines consecutive line comments and applies metadata overrides', async () => {
  const text = [declaration, '// @arch owner user:people/max', '// @arch system system:commerce/store', '// @arch partOf shell', '// @arch dependsOn pricing-module', '// @arch dependsOn resource:cart/cart-db', 'export const basket = {};'].join('\n');
  const [basket] = await extractCatalog([{ path: 'src/basket.ts', text }], config);
  assert.equal(basket.spec.owner, 'user:people/max');
  assert.equal(basket.spec.system, 'system:commerce/store');
  assert.equal(basket.spec.subcomponentOf, 'component:storefront/shell');
  assert.deepEqual(basket.spec.dependsOn, ['component:storefront/pricing-module', 'resource:cart/cart-db']);
});

test('two business modules in a file remain separate', async () => {
  const text = [declaration, 'export const basket = {};', '// @arch component comparison module -- Compare products', '// @arch calls api:pricing/pricing-api', 'export const comparison = {};'].join('\n');
  const result = await extractCatalog([{ path: 'src/modules.ts', text }], config);
  assert.deepEqual(result.map(entity => entity.metadata.name), ['basket', 'comparison']);
  assert.equal(result[0].spec.consumesApis, undefined);
  assert.deepEqual(result[1].spec.consumesApis, ['api:pricing/pricing-api']);
});

test('does not invent entities for unmarked primitive UI components', async () => {
  const result = await extractCatalog([
    { path: 'src/basket.ts', text: declaration },
    { path: 'src/Button.tsx', text: 'export const Button = () => <button>Buy</button>;' },
  ], config);
  assert.equal(result.length, 1);
});

test('actual comments inside template interpolation are recognized, template text is not', async () => {
  const text = 'const label = `// @arch component fake module -- Fake ${ /* @arch component basket module -- Real */ 1 }`;';
  const result = await extractCatalog([{ path: 'src/basket.ts', text }], config);
  assert.deepEqual(result.map(entity => entity.metadata.name), ['basket']);
});

test('JSX text beginning on a new line cannot create a component', async () => {
  const text = [declaration, 'export const view = <div>', '// @arch component fake module -- Fake', '</div>;'].join('\n');
  const result = await extractCatalog([{ path: 'src/basket.tsx', text }], config);
  assert.deepEqual(result.map(entity => entity.metadata.name), ['basket']);
});

test('does not recognize prose mentions or tags with a different prefix', async () => {
  const text = [declaration, '// TODO @arch component fake module -- Fake', '// @architecture component fake module -- Fake'].join('\n');
  const result = await extractCatalog([{ path: 'src/basket.ts', text }], config);
  assert.equal(result.length, 1);
});

for (const [name, text, pattern] of [
  ['unknown verb', `${declaration}\n// @arch invokes api:cart/cart-api`, /src\/basket.ts:2: Unknown @arch verb/],
  ['missing verb', `${declaration}\n// @arch`, /Missing @arch verb/],
  ['missing component description', '// @arch component basket module', /Expected component/],
  ['empty description', '// @arch component basket module -- ', /Empty description/],
  ['multiple targets', `${declaration}\n// @arch calls api:cart/first api:cart/second`, /Expected one target/],
  ['metadata without declaration', '// @arch owner cart-team', /must start with @arch component/],
  ['repeated declaration', `${declaration}\n// @arch component second module -- Second`, /Repeated component/],
  ['repeated owner', `${declaration}\n// @arch owner first\n// @arch owner second`, /Repeated metadata/],
  ['repeated provider', `${declaration}\n// @arch provides api:cart/cart-api\n// @arch provides api:cart/cart-api`, /Repeated relation/],
  ['wrong API kind', `${declaration}\n// @arch calls resource:cart/cart-db`, /Expected api reference/],
  ['wrong parent kind', `${declaration}\n// @arch partOf resource:cart/cart-db`, /Expected component reference/],
  ['external pseudo-kind', `${declaration}\n// @arch uses external:sentry`, /requires an explicit Component or Resource/],
  ['wrong metadata description', `${declaration}\n// @arch owner team -- Notes`, /Description is not supported/],
  ['discarded provider description', `${declaration}\n// @arch provides api:cart/cart-api -- Notes`, /Describe provided APIs/],
  ['syntax error', `${declaration}\nexport const basket = {`, /Invalid source syntax/],
]) {
  test(`rejects ${name} with an actionable diagnostic`, async () => {
    await assert.rejects(extractCatalog([{ path: 'src/basket.ts', text }], config), pattern);
  });
}

test('rejects a source language without an adapter', async () => {
  await assert.rejects(extractCatalog([{ path: 'src/basket.py', text: declaration }], config), /Unsupported source language/);
});

test('rejects duplicate components across files', async () => {
  await assert.rejects(extractCatalog([
    { path: 'src/first.ts', text: declaration }, { path: 'src/second.ts', text: declaration },
  ], config), /Duplicate entity/);
});

test('a provider cannot fabricate a missing API definition', async () => {
  const text = `${declaration}\n// @arch provides api:cart/cart-api`;
  await assert.rejects(extractCatalog([{ path: 'src/basket.ts', text }], config), /local definition/);
  const result = await extractCatalog([{ path: 'src/basket.ts', text }], { ...config, entities: [inlineApi] });
  assert.deepEqual(result.find(entity => entity.kind === 'Component').spec.providesApis, ['api:cart/cart-api']);
  assert.equal(result.find(entity => entity.kind === 'API').spec.definition, inlineApi.spec.definition);
});

test('config-defined entities normalize native Backstage references', async () => {
  const api = structuredClone(inlineApi);
  api.spec.owner = 'Cart-Team';
  api.spec.system = 'platform';
  const result = await extractCatalog([{ path: 'src/basket.ts', text: declaration }], { ...config, entities: [api] });
  assert.equal(result[0].spec.owner, 'group:cart/cart-team');
  assert.equal(result[0].spec.system, 'system:cart/platform');
});

test('application-level Sentry is not copied onto every business module', async () => {
  const sentry = {
    apiVersion: 'backstage.io/v1alpha1', kind: 'Resource',
    metadata: { name: 'sentry', namespace: 'external', description: 'Error reporting' },
    spec: { type: 'external-service', owner: 'group:default/platform-team', architecture: { external: true } },
  };
  const text = [declaration, 'export const basket = {};', '// @arch component comparison module -- Compare products', 'export const comparison = {};'].join('\n');
  const result = await extractCatalog([{ path: 'src/modules.ts', text }], { ...config, uses: ['resource:external/sentry'], entities: [sentry] });
  assert.deepEqual(result.find(entity => entity.metadata.name === 'basket').spec.dependsOn, ['resource:external/sentry']);
  assert.equal(result.find(entity => entity.metadata.name === 'comparison').spec.dependsOn, undefined);
  assert.equal(result.find(entity => entity.metadata.name === 'sentry').spec.architecture.external, true);
});

test('missing root application is reported instead of inventing a root node', async () => {
  await assert.rejects(extractCatalog([{ path: 'src/unmarked.ts', text: 'export const Button = {};' }], config), /Application declaration not found/);
});

test('generation refuses an inline inferred fact', async () => {
  const api = structuredClone(inlineApi);
  api.spec.architecture = { provenance: 'inferred' };
  await assert.rejects(extractCatalog([{ path: 'src/basket.ts', text: declaration }], { ...config, entities: [api] }), /cannot promote inferred/);
});

test('generation is stable when input file order changes', async () => {
  const inputs = [
    { path: 'src/basket.ts', text: declaration },
    { path: 'src/comparison.ts', text: '// @arch component comparison module -- Compare products' },
  ];
  assert.deepEqual(await extractCatalog(inputs, config), await extractCatalog([...inputs].reverse(), config));
});

async function repository(context) {
  const root = await mkdtemp(join(tmpdir(), 'arch-extract-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src/basket.ts'), declaration);
  return root;
}

test('repository extraction reads configured sources without writing a catalog', async context => {
  const root = await repository(context);
  const source = join(root, 'src/basket.ts');
  const before = await readFile(source, 'utf8');
  const result = await extractRepository(root, config);
  assert.equal(result[0].metadata.name, 'basket');
  assert.equal(result[0].spec.architecture.source.path, 'src/basket.ts');
  assert.equal(await readFile(source, 'utf8'), before);
  await assert.rejects(readFile(join(root, config.output)), { code: 'ENOENT' });
});

test('repository extraction respects exclude patterns and ignores non-code files', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'src/basket.test.ts'), '// @arch component fake module -- Test helper');
  await writeFile(join(root, 'src/notes.txt'), '// @arch component fake module -- Not code');
  const result = await extractRepository(root, { ...config, exclude: ['**/*.test.ts'] });
  assert.deepEqual(result.map(entity => entity.metadata.name), ['basket']);
});

test('mandatory excludes prevent dependency and build-output declarations from becoming facts', async context => {
  const root = await repository(context);
  for (const directory of ['node_modules', '.git', 'dist', 'coverage']) {
    await mkdir(join(root, directory));
    await writeFile(join(root, directory, 'fake.ts'), '// @arch component fake module -- Generated');
  }
  const result = await extractRepository(root, { ...config, include: ['**/*'] });
  assert.deepEqual(result.map(entity => entity.metadata.name), ['basket']);
});

test('overlapping include patterns do not duplicate declarations', async context => {
  const root = await repository(context);
  const result = await extractRepository(root, { ...config, include: ['src/**/*', 'src/*.ts'] });
  assert.equal(result.length, 1);
});

test('selected source symlinks are rejected before reading their target', async context => {
  const root = await repository(context);
  const outside = await mkdtemp(join(tmpdir(), 'arch-outside-'));
  context.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'foreign.ts'), '// @arch component foreign module -- Outside');
  await createLinkFixture(join(outside, 'foreign.ts'), join(root, 'src/foreign.ts'));
  await assert.rejects(extractRepository(root, config), /Source symlink is not allowed/);
});

test('large source files fail rather than consuming unbounded parsing resources', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'src/large.ts'), ' '.repeat(2 * 1024 * 1024 + 1));
  await assert.rejects(extractRepository(root, config), /Source exceeds 2 MiB/);
});

for (const [verb, target, type, field, normalized] of [
  ['calls', 'cart/cart-api', 'calls', 'consumesApis', 'api:cart/cart-api'],
  ['publishes', 'cart/cart-api', 'publishes', 'providesApis', 'api:cart/cart-api'],
  ['subscribes', 'cart/cart-api', 'subscribes', 'consumesApis', 'api:cart/cart-api'],
  ['reads', 'store', 'reads', 'dependsOn', 'resource:storefront/store'],
  ['writes', 'store', 'writes', 'dependsOn', 'resource:storefront/store'],
  ['sharesState', 'store', 'shares-state', 'dependsOn', 'resource:storefront/store'],
  ['hosts', 'checkout', 'hosts', undefined, 'component:storefront/checkout'],
  ['uses', 'component:external/sentry', 'uses', 'dependsOn', 'component:external/sentry'],
]) {
  test(`${verb} maps to the declared interaction and appropriate native field`, async () => {
    const api = structuredClone(inlineApi);
    if (verb === 'publishes' || verb === 'subscribes') {
      api.spec.type = 'asyncapi';
      api.spec.definition = 'asyncapi: 3.0.0';
    }
    const result = await extractCatalog([{ path: 'src/basket.ts', text: `${declaration}\n// @arch ${verb} ${target}` }], { ...config, entities: [api] });
    const basket = result.find(entity => entity.kind === 'Component');
    assert.equal(basket.spec.architecture.interactions[0].type, type);
    assert.equal(basket.spec.architecture.interactions[0].target, normalized);
    if (field) assert.deepEqual(basket.spec[field], [normalized]);
    else {
      assert.equal(basket.spec.dependsOn, undefined);
      assert.equal(basket.spec.subcomponentOf, undefined);
    }
  });
}

test('a selected directory symlink cannot import outside code', async context => {
  const root = await repository(context);
  const outside = await mkdtemp(join(tmpdir(), 'arch-outside-dir-'));
  context.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'foreign.ts'), '// @arch component foreign module -- Outside');
  await createLinkFixture(outside, join(root, 'src/outside'), 'dir');
  try {
    const result = await extractRepository(root, config);
    assert.deepEqual(result.map(entity => entity.metadata.name), ['basket']);
  } catch (error) {
    assert.match(error.message, /Source (is outside the repository|path traverses a symlink|symlink is not allowed)/);
  }
});

test('generation also validates containment cycles introduced in annotations', async () => {
  const text = [declaration, '// @arch partOf comparison', 'export const basket = {};', '// @arch component comparison module -- Compare', '// @arch partOf basket', 'export const comparison = {};'].join('\n');
  await assert.rejects(extractCatalog([{ path: 'src/modules.ts', text }], config), /Containment cycle/);
});
