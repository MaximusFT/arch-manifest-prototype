import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { loadSnapshot } from '../src/snapshot.ts';
import { validateDemo } from './cedar-materials.mjs';

const root = process.argv[2];
if (!root) throw new Error('Supply the generated site directory');
async function walk(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink() && !/^(?:\.git|\.env|\.local|repositories|node_modules)(?:$|[./])/i.test(entry.name), `Unexpected site entry: ${entry.name}`);
    const name = `${prefix}${entry.name}`;
    if (entry.isDirectory()) files.push(...await walk(join(directory, entry.name), `${name}/`));
    else { assert.ok(entry.isFile() && !/\.tsx?$/.test(entry.name), `Unexpected source or special file: ${name}`); files.push(name); }
  }
  return files.sort();
}
const require = createRequire(import.meta.url);
const vendor = join(dirname(require.resolve('yaml/package.json')), 'browser');
const dependencies = await walk(vendor);
const expected = '.nojekyll after.yaml analysis-panel.js app.js catalog-validator.js catalog.schema.json catalogs/core.yaml catalogs/integrations.yaml catalogs/workspace.yaml combined.yaml compare.js demo.js demo.json evidence-validator.js frontend.js impact.js index.html journeys.json layout.js mark.svg package.json projection.js research.js runtime.js runtime.json snapshot.json static-catalog.js style.css usage.js vendor/ajv-LICENSE vendor/fast-deep-equal-LICENSE vendor/yaml-LICENSE webmcp.js'.split(' ');
assert.deepEqual(await walk(root), [...expected, ...dependencies.map(name => `vendor/yaml/${name}`)].sort());
for (const name of dependencies) assert.deepEqual(await readFile(join(root, 'vendor/yaml', name)), await readFile(join(vendor, name)), name);
for (const name of ['index.html', 'app.js', 'demo.js', 'style.css', 'combined.yaml', 'journeys.json', 'snapshot.json', 'demo.json', 'vendor/yaml-LICENSE', 'vendor/ajv-LICENSE', 'vendor/fast-deep-equal-LICENSE']) {
  assert.ok((await readFile(join(root, name))).length, `${name} is empty`);
}
const json = async name => JSON.parse(await readFile(join(root, name), 'utf8'));
const snapshot = await loadSnapshot(join(root, 'snapshot.json'));
const demo = validateDemo(await json('demo.json'), snapshot);
const digest = createHash('sha256').update(await readFile(join(root, 'combined.yaml'))).digest('hex');
assert.equal(demo.catalogId, digest);
assert.equal((await json('journeys.json')).catalogId, digest);
assert.deepEqual([snapshot.model.byRef.size, snapshot.edges.size, snapshot.model.contractByRef.size], [52, 88, 8]);
assert.deepEqual(Object.fromEntries(snapshot.scenarios.map(item => [item.id, item.steps.length])), { 'create-order': 17, 'customer-profile': 8, 'external-account': 4 });
assert.ok(!snapshot.model.byRef.has('api:demo/reporting-api') && [...snapshot.edges.values()].some(edge => edge.target === 'api:demo/reporting-api'));
assert.equal(demo.stories.length, 2);
for (const story of demo.stories) {
  assert.equal(snapshot.edges.get(story.edge)?.source, story.ref);
  assert.ok(story.code && story.annotation && story.yaml);
  if (story.href) assert.ok(snapshot.inputs.some(input => story.href.includes(`/blob/${input.revision}/`)));
}
assert.doesNotMatch(await readFile(join(root, 'index.html'), 'utf8'), /(?:src|href|content)="\//);
console.log('Cedar site: materials, catalog hashes, inventory and artifact boundaries verified');