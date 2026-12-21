import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { diffCatalogs, mergeCatalogs } from '../src/catalog.ts';
import { parseCatalogYaml } from '../src/yaml.ts';

const [root] = process.argv.slice(2);
if (!root) throw new Error('Usage: node scripts/rehearse-explorer-pilot.mjs <generated-synthetic-cedar-directory>');
const started = performance.now();
const files = new Map(await Promise.all(['workspace', 'core', 'integrations'].map(async name => {
  const file = `${name}.yaml`;
  return [file, await readFile(join(root, 'catalogs', file), 'utf8')];
})));
const catalog = await mergeCatalogs(await Promise.all([...files.values()].map(text => parseCatalogYaml(text))));
const startInspection = performance.now();
const expected = [
  ['customer-search', 'calls', 'api:demo/customer-api'], ['customer-results', 'writes', 'resource:demo/selected-customer'],
  ['customer-summary', 'reads', 'resource:demo/selected-customer'], ['discount-preview', 'reads', 'resource:demo/selected-customer'],
  ['discount-preview', 'calls', 'api:demo/pricing-api'], ['order-confirmation', 'calls', 'api:demo/order-api'],
  ['order-service', 'depends-on', 'component:demo/place-order'], ['place-order', 'writes', 'resource:demo/order-db'],
  ['place-order', 'publishes', 'api:demo/purchase-events'], ['order-notifier', 'subscribes', 'api:demo/purchase-events'],
  ['order-notifier', 'calls', 'api:demo/sms-api'], ['external-crm', 'writes', 'resource:demo/external-account-store'],
];
const audit = { matched: 0, missing: 0, incorrect: 0, uncheckable: 0 };
for (const [name, type, target] of expected) {
  const edge = catalog.edges.find(edge => edge.source === `component:demo/${name}` && edge.type === type && edge.target === target);
  if (!edge) { audit.missing++; continue; }
  const { path, line } = edge.sourceLocation;
  if (!files.has(path)) { audit.uncheckable++; continue; }
  if (!files.get(path).split('\n')[line - 1]?.includes(`name: ${name},`)) { audit.incorrect++; continue; }
  audit.matched++;
}
const endInspection = performance.now();
const next = await parseCatalogYaml(await readFile(join(root, 'after.yaml'), 'utf8'));
const comparison = await diffCatalogs(catalog.entities, next);
const fieldChange = comparison.edges.changed.find(({ after }) => after.source === 'component:demo/discount-preview' && after.target === 'api:demo/customer-api');
const dependency = comparison.edges.added.find(edge => edge.source === 'component:demo/shopping-basket' && edge.type === 'uses' && edge.target === 'component:demo/design-system');
assert.deepEqual(audit, { matched: 12, missing: 0, incorrect: 0, uncheckable: 0 });
assert.deepEqual(fieldChange.before.operations[0].response.usedFields, ['tier']);
assert.deepEqual(fieldChange.after.operations[0].response.usedFields, ['tier', 'status']);
assert.ok(dependency);
console.log(JSON.stringify({ classification: 'synthetic rehearsal, not deployed behavior or human effort', audit,
  unavailable: ['real source confirmation', 'author and maintainer effort', 'human task timing'],
  changes: ['Cedar discount-preview adds declared response.status use', 'Cedar shopping-basket adds a uses dependency on design-system'],
  toolMilliseconds: { merge: Math.round(startInspection - started), audit: Math.round(endInspection - startInspection), compare: Math.round(performance.now() - endInspection) } }, null, 2));