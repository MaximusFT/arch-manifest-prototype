import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { validateEvidence } from '../src/index.ts';

const fixture = JSON.parse(await readFile(new URL('../examples/commerce/arch.evidence.json', import.meta.url), 'utf8'));

test('validates a scenario with mapped and unmapped calls and returns a copy', () => {
  const evidence = validateEvidence(fixture);
  assert.deepEqual(evidence, fixture);
  assert.notEqual(evidence.observations[0], fixture.observations[0]);
  assert.equal(evidence.observations[2].target, undefined);
  assert.deepEqual(validateEvidence({ ...fixture, coveredCallers: [], observations: [] }).observations, []);
});

test('rejects unsupported versions, incomplete provenance, and invalid call refs', () => {
  const call = fixture.observations[0];
  assert.throws(() => validateEvidence({ ...fixture, version: '0.2' }), /version/);
  assert.throws(() => validateEvidence({ ...fixture, provenance: { ...fixture.provenance, runId: undefined } }), /runId/);
  assert.throws(() => validateEvidence({ ...fixture, observations: [{ ...call, type: 'publishes' }] }), /type/);
  assert.throws(() => validateEvidence({ ...fixture, observations: [{ ...call, source: 'basket-domain' }] }), /source/);
  assert.throws(() => validateEvidence({
    ...fixture,
    observations: [{ ...call, target: 'component:cart/cart-service' }],
  }), /target/);
});

test('distinguishes repeated calls from duplicate observation IDs', () => {
  const call = fixture.observations[0];
  const repeated = { ...call, id: 'basket-restore-retry' };
  assert.equal(validateEvidence({ ...fixture, observations: [call, repeated] }).observations.length, 2);
  assert.throws(() => validateEvidence({
    ...fixture,
    observations: [call, { ...call, target: 'api:pricing/pricing-api' }],
  }), /Duplicate runtime observation id: basket-restore/);
});
