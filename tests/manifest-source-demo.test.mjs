import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { buildCrmSource, repositories } from '../scripts/demo-crm-source.mjs';
import { runCli } from '../src/cli.ts';
import { mergeCatalogs } from '../src/catalog.ts';
import { viewerModel, projectExplorer, identity } from '../src/projection.ts';
import { edgeId, loadSnapshot } from '../src/snapshot.ts';
import { parseCatalogYaml } from '../src/yaml.ts';
import { fieldFinding } from '../viewer/impact.js';

const normalize = value => JSON.parse(JSON.stringify(value, (key, item) => {
  if (['source', 'sourceLocation'].includes(key) && item?.path && item?.line) return undefined;
  if (key === 'interactions') return item.length ? item.toSorted((left, right) => `${left.type}:${left.target}`.localeCompare(`${right.type}:${right.target}`, 'en')) : undefined;
  if (['dependsOn', 'providesApis', 'consumesApis'].includes(key)) return item.toSorted();
  return key === 'definition' ? parse(item) : item;
}));

test('source Cedar matches all independent declarations and a source-only mutation changes the field result', async context => {
  const root = await mkdtemp(join(tmpdir(), 'arch-source-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const fixtures = join(root, 'fixtures');
  await cp(new URL('../examples/crm-source/', import.meta.url), fixtures, { recursive: true });
  const info = { revision: 'a'.repeat(40), workingTree: true };
  const output = join(root, 'original');
  await mkdir(output);
  const { site, repos } = await buildCrmSource(output, fixtures, info);
  const before = [];
  const after = [];
  for (const repository of repositories) {
    const dir = join(repos, repository);
    const original = await readFile(new URL(`../examples/crm/${repository}.yaml`, import.meta.url), 'utf8');
    const generated = await readFile(join(site, 'catalogs', `${repository}.yaml`), 'utf8');
    const compare = catalogs => normalize(catalogs.toSorted((left, right) => identity(left).localeCompare(identity(right))));
    before.push(await parseCatalogYaml(original));
    after.push(await parseCatalogYaml(generated));
    assert.deepEqual(compare(after.at(-1)), compare(before.at(-1)));
    for (const entity of after.at(-1)) {
      const { path, line } = entity.spec.architecture.source;
      const lines = (await readFile(join(dir, path), 'utf8')).split('\n');
      assert.match(lines[line - 1], entity.kind === 'Component' ? new RegExp(`@arch component ${entity.metadata.name} `) : /@arch entity/);
      for (const interaction of entity.spec.architecture.interactions ?? []) {
        assert.ok(lines[interaction.source.line - 1].includes(interaction.target));
        for (const operation of interaction.operations ?? []) assert.ok(lines[operation.source.line - 1].includes(`@arch operation ${operation.name}`));
      }
    }
    assert.equal(await runCli(['extract', '--root', dir]), 0);
    assert.equal(await readFile(join(dir, 'arch.catalog.yaml'), 'utf8'), generated);
  }
  const merged = await mergeCatalogs(after);
  assert.deepEqual(normalize(merged), normalize(await mergeCatalogs(before)));
  const snapshot = await loadSnapshot(join(site, 'snapshot.json'));
  assert.deepEqual(snapshot.scenarios.map(entry => entry.steps.length), [17, 8, 4]);
  assert.equal(snapshot.scenarios[0].steps[1].edge.target, snapshot.scenarios[0].steps[2].edge.target);
  assert.notEqual(edgeId(snapshot.scenarios[0].steps[1].edge), edgeId(snapshot.scenarios[0].steps[2].edge));
  const loyalty = join(fixtures, 'workspace/src/loyalty-information.ts');
  const text = await readFile(loyalty, 'utf8');
  await writeFile(loyalty, text.replace(/^.*@arch response .*$/m, ' * @arch response {"type":"CustomerSummary"}'));
  const moved = join(root, 'mutated');
  await mkdir(moved);
  const modified = await buildCrmSource(moved, fixtures, info);
  const updated = await loadSnapshot(join(modified.site, 'snapshot.json'));
  const ref = 'component:demo/loyalty-information';
  const call = model => viewerModel(model, edgeId).edges.find(edge => edge.source === ref && edge.type === 'calls');
  const subject = { operation: 'GetCustomer', direction: 'response', field: 'tier' };
  assert.equal(fieldFinding(call(snapshot.model), subject), 'used');
  assert.equal(fieldFinding(call(updated.model), subject), 'details-unknown');
  assert.notEqual(call(snapshot.model).operations[0].response.usedFields, undefined);
  assert.notEqual((await readFile(join(site, 'journeys.json'), 'utf8')), (await readFile(join(modified.site, 'journeys.json'), 'utf8')));
  assert.equal(projectExplorer(merged).byRef.size, 52);
});