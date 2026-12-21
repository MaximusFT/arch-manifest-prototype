import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { buildCrmSite } from '../scripts/build-crm-site.mjs';
import { mergeCatalogs } from '../src/catalog.ts';
import { buildExplorer } from '../src/explore.ts';
import { viewerModel } from '../src/projection.ts';
import { edgeId } from '../src/snapshot.ts';
import { parseCatalogYaml } from '../src/yaml.ts';

test('CRM build preloads combined YAML and shares projection with the Node viewer', async context => {
  const root = await mkdtemp(join(tmpdir(), 'arch-crm-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  await buildCrmSite(root);
  const read = file => readFile(join(root, file), 'utf8');
  assert.match(await read('index.html'), /name="default-manifest" content="combined\.yaml"/);
  assert.match(await read('index.html'), /src="\.\/app\.js"/);
  const inputs = await Promise.all(['workspace', 'core', 'integrations'].map(async name => parseCatalogYaml(await read(`catalogs/${name}.yaml`))));
  const combined = await read('combined.yaml');
  const parsed = await parseCatalogYaml(combined);
  const merged = await mergeCatalogs(inputs);
  for (const entity of merged.entities) {
    const { path, line } = entity.spec.architecture.source;
    assert.ok((await read(`catalogs/${path}`)).split('\n')[line - 1].includes(`name: ${entity.metadata.name},`));
  }
  assert.deepEqual(merged.unresolved, ['api:demo/reporting-api']);
  assert.equal(parsed.length, merged.entities.length);
  const { parse, open } = await import(pathToFileURL(join(root, 'static-catalog.js')).href);
  assert.deepEqual(await parse(combined), { loaded: true, ...viewerModel(await buildExplorer(inputs), edgeId) });
  assert.deepEqual(await parse(await read('catalogs/workspace.yaml')), { loaded: true, ...viewerModel(await buildExplorer([inputs[0]]), edgeId) });
  await assert.rejects(parse('not a manifest'), /Invalid architecture catalog/);
  await assert.rejects(parse(`${combined}\n---\n${await read('catalogs/workspace.yaml')}`), /Duplicate entity/);
  for (const path of ['../catalog.yaml', '//example.test/catalog.yaml', 'https://example.test/catalog.yaml']) {
    await assert.rejects(open(path, 'https://example.test/project/'), /relative YAML path/);
  }
});