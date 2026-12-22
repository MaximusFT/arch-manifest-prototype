import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { mergeCatalogs } from '../src/catalog.ts';
import { canonicalLines } from '../src/files.ts';
import { parseCatalogYaml } from '../src/yaml.ts';

const digest = value => createHash('sha256').update(value).digest('hex');
const journeyHash = '15b342d2e4de289a34e5869f445a8fe3b2bc1d809989525a4906880a21e94124';
const journeyDigest = value => digest(canonicalLines(value));
const journeys = () => readFile(new URL('../examples/crm/journeys.mjs', import.meta.url), 'utf8');

test('F7 a legacy CRLF checkout keeps the pinned Journey hash but content changes do not', async () => {
  const text = (await journeys()).replaceAll('\r\n', '\n');
  assert.equal(journeyDigest(text), journeyHash);
  assert.equal(journeyDigest(text.replaceAll('\n', '\r\n')), journeyHash);
  assert.notEqual(journeyDigest(`${text}\r\n// Changed journey source\r\n`), journeyHash);
});

test('independent Cedar baseline pins every entity, edge, contract and journey', async () => {
  const read = name => readFile(new URL(`../examples/crm/${name}`, import.meta.url), 'utf8');
  const catalogs = await Promise.all(['workspace', 'core', 'integrations'].map(async name => parseCatalogYaml(await read(`${name}.yaml`))));
  const projection = await mergeCatalogs(catalogs);
  assert.deepEqual([projection.entities.length, projection.edges.length, projection.contracts.length], [52, 88, 8]);
  assert.deepEqual(projection.unresolved, ['api:demo/reporting-api']);
  assert.equal(digest(JSON.stringify(projection)), 'cbed274f06fa4a8739ccad869be2fbfd308250bfc97630b610edda159e9c15cb');
  assert.equal(journeyDigest(await journeys()), journeyHash);
});