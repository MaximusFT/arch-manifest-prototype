import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FieldFormatEntityPolicy,
  SchemaValidEntityPolicy,
  apiEntityV1alpha1Validator,
  componentEntityV1alpha1Validator,
  resourceEntityV1alpha1Validator,
  systemEntityV1alpha1Validator,
} from '@backstage/catalog-model';

const cases = [
  ['Component', componentEntityV1alpha1Validator, {
    type: 'module', lifecycle: 'production', owner: 'group:default/checkout-team',
  }],
  ['API', apiEntityV1alpha1Validator, {
    type: 'graphql', lifecycle: 'production', owner: 'group:default/checkout-team',
    definition: 'type Query { cartId: ID! }',
  }],
  ['Resource', resourceEntityV1alpha1Validator, {
    type: 'database', owner: 'group:default/checkout-team',
  }],
  ['System', systemEntityV1alpha1Validator, {
    owner: 'group:default/checkout-team',
  }],
];

for (const [kind, validator, spec] of cases) {
  test(`${kind}: runtime validators and policies retain a spec extension`, async () => {
    const entity = {
      apiVersion: 'backstage.io/v1alpha1', kind,
      metadata: { name: 'checkout', namespace: 'commerce' },
      spec: {
        ...spec,
        architecture: {
          version: '0.1',
          interactions: [{ type: 'reads', target: 'resource:commerce/cart-db' }],
        },
      },
    };
    assert.equal(await validator.check(entity), true);
    assert.equal(await new SchemaValidEntityPolicy().enforce(entity), entity);
    assert.equal(await new FieldFormatEntityPolicy().enforce(entity), entity);
    assert.equal(entity.spec.architecture.interactions[0].type, 'reads');
  });

  test(`${kind}: runtime validator rejects an unknown envelope field`, async () => {
    await assert.rejects(() => validator.check({
      apiVersion: 'backstage.io/v1alpha1', kind,
      metadata: { name: 'checkout' }, spec, architecture: { version: '0.1' },
    }), /additional propert/i);
  });

  test(`${kind}: runtime validator rejects missing ownership`, async () => {
    const invalidSpec = { ...spec };
    delete invalidSpec.owner;
    await assert.rejects(() => validator.check({
      apiVersion: 'backstage.io/v1alpha1', kind,
      metadata: { name: 'checkout' }, spec: invalidSpec,
    }), /owner/);
  });
}

test('API: a provider tag alone cannot produce a valid API entity', async () => {
  await assert.rejects(() => apiEntityV1alpha1Validator.check({
    apiVersion: 'backstage.io/v1alpha1', kind: 'API',
    metadata: { name: 'checkout-api' },
    spec: { type: 'openapi', lifecycle: 'production', owner: 'checkout-team' },
  }), /definition/);
});