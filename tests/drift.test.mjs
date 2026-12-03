import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { analyzeDrift, extractRepository, parseConfigYaml } from '../src/index.ts';

const commerce = new URL('../examples/commerce/', import.meta.url);
const evidence = JSON.parse(await readFile(new URL('arch.evidence.json', commerce), 'utf8'));
const catalogs = await Promise.all(['storefront', 'cart', 'pricing'].map(async name => {
  const root = new URL(`${name}/`, commerce);
  const config = await parseConfigYaml(await readFile(new URL('arch.config.yaml', root), 'utf8'));
  return extractRepository(fileURLToPath(root), config);
}));

test('compares commerce calls and links findings to observations and declarations', async () => {
  const report = await analyzeDrift(catalogs, evidence);
  const [confirmed, undeclared, unresolved] = report.findings;
  assert.deepEqual(report.provenance, evidence.provenance);
  assert.deepEqual(report.findings.map(finding => finding.status), ['confirmed', 'undeclared', 'unresolved']);
  assert.equal(confirmed.observation.id, 'basket-restore');
  assert.equal(confirmed.declaration.target, 'api:cart/cart-api');
  assert.equal(confirmed.declaration.sourceLocation.path, 'src/index.ts');
  assert.equal(undeclared.observation.id, 'comparison-cart');
  assert.equal(unresolved.observation.id, 'comparison-unmapped');
  assert.deepEqual(unresolved.reasons, ['missing-target']);

  const reversed = {
    ...evidence,
    coveredCallers: [...evidence.coveredCallers].reverse(),
    observations: [...evidence.observations].reverse(),
  };
  assert.deepEqual(await analyzeDrift([...catalogs].reverse(), reversed), report);
  assert.equal(reversed.observations[0].id, 'comparison-unmapped');
});

test('reports absent calls only within coverage and with no possible unresolved match', async () => {
  const caller = 'component:storefront/comparison-page';
  const covered = { ...evidence, coveredCallers: [caller], observations: [] };
  const report = await analyzeDrift(catalogs, covered);
  assert.deepEqual(report.findings.map(finding => [
    finding.status, finding.declaration.source, finding.declaration.target,
  ]), [['not_observed', caller, 'api:pricing/pricing-api']]);

  const partial = { id: 'unknown-caller', type: 'calls', target: 'api:pricing/pricing-api' };
  const possibleMatch = await analyzeDrift(catalogs, { ...covered, observations: [partial] });
  assert.deepEqual(possibleMatch.findings.map(finding => finding.status), ['unresolved']);

  const differentTarget = await analyzeDrift(catalogs, {
    ...covered, observations: [{ ...partial, target: 'api:cart/cart-api' }],
  });
  assert.deepEqual(differentTarget.findings.map(finding => finding.status), ['unresolved', 'not_observed']);
  assert.deepEqual((await analyzeDrift(catalogs, { ...covered, coveredCallers: [] })).findings, []);
});

test('keeps observations unresolved when referenced entities are outside the supplied catalogs', async () => {
  const report = await analyzeDrift([catalogs[0]], {
    ...evidence,
    observations: [evidence.observations[0], {
      ...evidence.observations[1], source: 'component:another/caller',
    }],
  });
  assert.deepEqual(report.findings.map(finding => [finding.status, finding.reasons]), [
    ['unresolved', ['unknown-target']],
    ['unresolved', ['unknown-source', 'unknown-target']],
  ]);
});

test('native consumption alone does not confirm an observed call', async () => {
  const profile = structuredClone(catalogs);
  const consumer = profile[0].find(entity => entity.metadata.name === 'basket-domain');
  consumer.spec.architecture.interactions = consumer.spec.architecture.interactions.filter(edge => edge.type !== 'calls');
  const report = await analyzeDrift(profile, {
    ...evidence, coveredCallers: [], observations: [evidence.observations[0]],
  });
  assert.equal(report.findings[0].status, 'undeclared');
});
