import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stringify } from 'yaml';
import { encodeCatalogYaml, GENERATED_MARKER, parseCatalogYaml, parseConfigYaml, readYamlFile, writeGeneratedCatalog } from '../src/yaml.ts';
import { createLinkFixture } from './fixtures/links.mjs';

const config = {
  version: '0.1', namespace: 'storefront', application: 'component:storefront/basket',
  defaults: { system: 'system:commerce/platform', owner: 'group:default/cart-team', lifecycle: 'production' },
  output: 'arch.catalog.yaml', include: ['src/**/*'],
};
const commerce = JSON.parse(await readFile(new URL('./fixtures/commerce.json', import.meta.url), 'utf8'));
const entities = commerce.repositories.flatMap(repository => repository.entities);

test('parses the actual YAML repository configuration', async () => {
  assert.deepEqual(await parseConfigYaml(stringify(config)), config);
});

test('Backstage YAML stream round-trips all commerce entities and multiline API contracts', async () => {
  const text = await encodeCatalogYaml(entities);
  const decoded = await parseCatalogYaml(text);
  assert.equal(decoded.length, 16);
  assert.equal(decoded.find(entity => entity.metadata.name === 'cart-api').spec.definition, entities.find(entity => entity.metadata.name === 'cart-api').spec.definition);
  assert.equal(text.startsWith(`${GENERATED_MARKER}\n`), true);
  assert.match(text, /\n---\n/);
});

test('serialization is independent of entity order and object key order', async () => {
  const reversed = [...entities].reverse().map(entity => ({ spec: entity.spec, metadata: entity.metadata, kind: entity.kind, apiVersion: entity.apiVersion }));
  assert.equal(await encodeCatalogYaml(entities), await encodeCatalogYaml(reversed));
});

for (const [label, text, pattern] of [
  ['duplicate mapping key', 'version: "0.1"\nversion: "0.2"', /unique|duplicate/i],
  ['multiple config documents', 'version: "0.1"\n---\nversion: "0.1"', /exactly one/],
  ['empty config', '', /exactly one/],
  ['unknown YAML tag', '!!js/function "function() {}"', /tag/i],
  ['YAML alias', 'application: &root basket\nnamespace: *root', /alias/i],
  ['broken YAML', 'version: [', /flow sequence/i],
]) {
  test(`rejects ${label} rather than silently interpreting it`, async () => {
    await assert.rejects(parseConfigYaml(text), pattern);
  });
}

test('catalog input is a stream of entities, not a custom wrapper or JSON array', async () => {
  await assert.rejects(parseCatalogYaml(stringify(entities)), /Invalid catalog/);
  await assert.rejects(parseCatalogYaml(''), /Invalid catalog/);
});

async function directory(context) {
  const root = await mkdtemp(join(tmpdir(), 'arch-yaml-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('atomic writer creates, preserves unchanged files and updates owned output', async context => {
  const root = await directory(context);
  const path = join(root, 'arch.catalog.yaml');
  const text = await encodeCatalogYaml(entities);
  assert.equal(await writeGeneratedCatalog(path, text), 'created');
  const before = await stat(path);
  assert.equal(await writeGeneratedCatalog(path, text), 'unchanged');
  assert.equal((await stat(path)).mtimeMs, before.mtimeMs);
  const changed = structuredClone(entities);
  changed[0].metadata.description = 'Updated commerce product';
  const updated = await encodeCatalogYaml(changed);
  assert.equal(await writeGeneratedCatalog(path, updated), 'updated');
  assert.equal(await readFile(path, 'utf8'), updated);
  assert.deepEqual(await readdir(root), ['arch.catalog.yaml']);
});

test('hand-written files are not overwritten', async context => {
  const root = await directory(context);
  const path = join(root, 'arch.catalog.yaml');
  await writeFile(path, 'kind: Component\n');
  await assert.rejects(writeGeneratedCatalog(path, await encodeCatalogYaml(entities)), /hand-written/);
  assert.equal(await readFile(path, 'utf8'), 'kind: Component\n');
});

test('even a marked catalog-info.yaml cannot be overwritten', async context => {
  const root = await directory(context);
  const path = join(root, 'catalog-info.yaml');
  const text = await encodeCatalogYaml(entities);
  await writeFile(path, text);
  await assert.rejects(writeGeneratedCatalog(path, text), /catalog\/config input/);
});

test('output symlink does not alter its target', async context => {
  const root = await directory(context);
  await mkdir(join(root, 'manual'));
  const target = join(root, 'manual', 'manual.yaml');
  await writeFile(target, 'manual: true\n');
  const path = join(root, 'arch.catalog.yaml');
  await createLinkFixture(target, path);
  await assert.rejects(writeGeneratedCatalog(path, await encodeCatalogYaml(entities)), /symlink/);
  assert.equal(await readFile(target, 'utf8'), 'manual: true\n');
});

test('YAML reading rejects non-file and symlink inputs before opening them', async context => {
  const root = await directory(context);
  await assert.rejects(readYamlFile(root), /regular file/);
  await mkdir(join(root, 'manual'));
  const target = join(root, 'manual', 'target.yaml');
  await writeFile(target, 'version: "0.1"\n');
  const alias = join(root, 'alias.yaml');
  await createLinkFixture(target, alias);
  await assert.rejects(readYamlFile(alias), /symlink/);
});

test('generated YAML preserves shell-shaped descriptions as data', async () => {
  const input = structuredClone(entities);
  input[0].metadata.description = '$(touch /tmp/arch-must-not-execute)';
  const text = await encodeCatalogYaml(input);
  const decoded = await parseCatalogYaml(text);
  assert.equal(decoded.find(entity => entity.kind === 'System').metadata.description, '$(touch /tmp/arch-must-not-execute)');
});
