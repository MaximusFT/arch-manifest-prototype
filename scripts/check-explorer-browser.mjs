import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function frontendRoute(page, url) {
  for (const width of [1440, 390, 780, 781]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await page.goto(url);
    const panel = page.locator('#frontend-panel');
    const inspector = page.locator('#inspector');
    await page.locator('#frontend-mode').click();
    await panel.getByRole('button', { name: 'Expand all' }).click();
    assert.equal(await panel.locator('.client-row').count(), 20);
    for (const desk of ['customer-desk', 'order-desk']) await panel.getByRole('button', { name: `Toggle ${desk}` }).press('Enter');
    await panel.getByRole('button', { name: /calls.*customer-api.*declarations/ }).first().click();
    await inspector.getByRole('heading', { name: 'Supporting declarations' }).waitFor();
    await panel.getByRole('button', { name: 'Expand all' }).click();
    await panel.locator('.client-row').filter({ hasText: 'customer-profile-page' }).getByRole('button', { name: 'Open page view' }).click();
    await panel.locator('.page-block').filter({ hasText: 'loyalty-information' }).getByRole('button', { name: /GetCustomer/ }).click();
    await inspector.getByText('GetCustomer', { exact: true }).waitFor();
    await inspector.getByRole('button', { name: 'customer-service', exact: true }).click();
    await inspector.getByRole('button', { name: 'Who uses this component?' }).click();
    await page.locator('#view-title').getByText(/Usage:/).waitFor();
    await page.goBack();
    await page.goBack();
    await page.locator('#view-title').getByText(/Page:/).waitFor();
    await page.goBack();
    await panel.locator('.client-row').filter({ hasText: 'create-order-page' }).getByRole('button', { name: 'Open page view' }).click();
    await panel.locator('.page-block').filter({ hasText: 'discount-preview' }).getByRole('button', { name: /reads · selected-customer/ }).click();
    await inspector.getByRole('button', { name: 'selected-customer', exact: true }).click();
    await inspector.getByRole('button', { name: 'Who reads or writes?' }).click();
    await inspector.getByText(/Writers/).first().waitFor();
    await page.goBack();
    await page.locator('#view-title').getByText(/Page:/).waitFor();
    await page.goBack();
    await page.locator('#view-title').getByText(/Frontend/).waitFor();
    await panel.getByRole('button', { name: 'Show diagram' }).click();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    if (width === 1440) {
      const graph = page.locator('#graph');
      const before = await graph.getAttribute('viewBox');
      const box = await graph.boundingBox();
      await page.mouse.move(box.x + 10, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 48, box.y + 110);
      await page.mouse.up();
      assert.notEqual(await graph.getAttribute('viewBox'), before);
    }
    await page.getByRole('button', { name: 'Fit diagram' }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(`${url}#scope=component%3Ademo%2Fagent-console&node=component%3Ademo%2Fcustomer-desk`);
    await inspector.getByRole('heading', { name: 'customer-desk', exact: true }).waitFor();
  }
}

export async function frontendImports(page, url, commercePath) {
  await page.goto(url);
  await page.locator('#open-catalog').waitFor();
  const input = page.locator('#catalog-file');
  const nav = page.locator('#components');
  const panel = page.locator('#frontend-panel');
  const load = async text => {
    await input.setInputFiles({ name: 'catalog.yaml', mimeType: 'application/yaml', buffer: Buffer.from(text) });
    await page.waitForFunction(() => !document.querySelector('#open-catalog').disabled);
    assert.equal(await page.locator('#catalog-error').isVisible(), false);
    await page.locator('#frontend-mode').click();
  };
  const architecture = { version: '0.1', provenance: 'declared', source: { path: 'catalog.yaml', line: 1 } };
  const component = (name, namespace, type, spec = {}) => ({ apiVersion: 'backstage.io/v1alpha1', kind: 'Component',
    metadata: { name, namespace, description: `${type} fixture` }, spec: { owner: 'group:demo/fixture', lifecycle: 'experimental', type, architecture, ...spec } });
  const stream = entities => entities.map(entity => JSON.stringify(entity)).join('\n---\n');
  if (commercePath) {
    await load(await readFile(commercePath));
    const root = panel.getByRole('combobox', { name: 'Frontend root' });
    const options = await root.locator('option').evaluateAll(options => options.map(option => option.value));
    const content = [];
    for (const ref of options.filter(Boolean)) {
      await root.selectOption(ref);
      content.push(await panel.textContent());
    }
    for (const name of ['checkout-page', 'basket-domain', 'product-store', 'comparison-page']) assert.ok(content.some(text => text.includes(name)), name);
  }
  const contract = 'api:beta/search';
  const hosted = 'component:beta/remote';
  const interaction = (type, target) => ({ type, target, provenance: 'declared' });
  await load(stream([
    component('shell', 'alpha', 'website', { architecture: { ...architecture, interactions: [interaction('hosts', hosted)] } }),
    component('shell', 'beta', 'website'), component('detached', 'alpha', 'page'),
    component('remote', 'beta', 'microfrontend', { subcomponentOf: 'component:beta/shell', consumesApis: [contract], architecture: { ...architecture, interactions: [interaction('calls', contract)] } }),
    component('provider-one', 'beta', 'service', { providesApis: [contract] }), component('provider-two', 'beta', 'service', { providesApis: [contract] }),
    { apiVersion: 'backstage.io/v1alpha1', kind: 'API', metadata: { name: 'search', namespace: 'beta', description: 'Fixture search' }, spec: { owner: 'group:demo/fixture', lifecycle: 'experimental', type: 'openapi', definition: 'openapi: 3.0.3', architecture } },
  ]));
  await panel.getByRole('combobox', { name: 'Frontend root' }).selectOption('component:alpha/shell');
  assert.equal(await panel.locator('.client-row').filter({ hasText: 'remote' }).count(), 0);
  await panel.getByRole('button', { name: 'Open branch' }).click();
  for (const provider of ['provider-one', 'provider-two']) await panel.getByRole('button', { name: provider }).waitFor();
  await panel.getByRole('combobox', { name: 'Frontend root' }).selectOption('component:alpha/detached');
  await panel.getByRole('button', { name: 'Open page view' }).click();
  await panel.getByText('No functional blocks declared for this page.').waitFor();
  await load(stream([component('backend', 'alpha', 'service')]));
  await panel.getByText('No website, microfrontend or page in this manifest.').waitFor();
  await nav.getByRole('button', { name: 'backend' }).waitFor();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
  try {
    for (const url of process.argv.slice(2)) {
      const page = await browser.newPage();
      await frontendRoute(page, url);
      await frontendImports(page, url, process.env.COMMERCE_CATALOG);
      await page.close();
      console.log(`Frontend route passed: ${url}`);
    }
  } finally { await browser.close(); }
}