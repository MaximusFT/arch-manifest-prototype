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
  await page.locator('#open-catalog:enabled').waitFor();
  const input = page.locator('#catalog-file');
  const nav = page.locator('#components');
  const panel = page.locator('#frontend-panel');
  const load = async text => {
    await input.setInputFiles({ name: 'catalog.yaml', mimeType: 'application/yaml', buffer: Buffer.from(text) });
    await page.waitForFunction(() => !document.querySelector('#open-catalog').disabled);
    const error = page.locator('#catalog-error');
    assert.equal(await error.isVisible(), false, await error.textContent());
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

export async function researchRoute(page, url, staticUrl) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await page.goto(url);
    const inspector = page.locator('#inspector');
    const journeys = page.locator('#scenario-nav');
    await page.locator('#frontend-mode').click();
    for (const [name, steps, message] of [['Open customer profile', 8, 'When the recent purchases block is opened'], ['Create order', 17, 'Only when notifications are enabled'], ['Sync external account', 4, 'External access and retention are not supplied']]) {
      await journeys.getByRole('button', { name, exact: true }).click();
      assert.ok(await inspector.getByRole('button', { name: 'Previous' }).isDisabled());
      await inspector.getByRole('button', { name: 'Next' }).click();
      await inspector.getByText(`Documented sequence · Step 2 of ${steps}`).waitFor();
      await inspector.getByRole('combobox', { name: 'Journey step' }).selectOption(String(steps - 1));
      await inspector.getByText(`Condition: ${message}`).waitFor();
      assert.ok(await inspector.getByRole('button', { name: 'Next' }).isDisabled());
      const other = await page.context().newPage();
      await other.goto(page.url());
      await other.locator('#inspector').getByText(`Condition: ${message}`).waitFor();
      await other.close();
      await inspector.getByRole('button', { name: 'Restart' }).click();
      await inspector.getByRole('button', { name: 'Exit journey' }).click();
      await page.locator('#view-title').getByText(/Frontend/).waitFor();
    }
    const search = page.getByRole('searchbox', { name: 'Search catalog' });
    for (const term of ['tier', 'GetCustomer', 'order-db', 'group:demo/orders-ui', 'discount-preview']) {
      await search.fill(term);
      assert.ok(await page.locator('.search-results .detail-group').count(), term);
    }
    await search.fill('tier');
    await page.locator('.search-results').getByRole('button', { name: /tier · response · usedFields · GetCustomer · api:demo\/customer-api · component:demo\/discount-preview/ }).click();
    await inspector.getByText('GetCustomer', { exact: true }).waitFor();
    const tools = page.locator('#research-tools');
    await tools.getByText('Filters', { exact: true }).click();
    await tools.locator('[data-filter=owner]').selectOption('group:demo/workspace');
    await tools.locator('[data-filter=edgeType]').selectOption('writes');
    await tools.locator('[data-filter=depth]').selectOption('2');
    await page.getByRole('button', { name: 'Reset search and filters' }).waitFor();
    await page.goBack();
    assert.equal(await tools.locator('[data-filter=depth]').inputValue(), '');
    await page.goForward();
    assert.equal(await tools.locator('[data-filter=depth]').inputValue(), '2');
    await tools.getByRole('button', { name: 'Reset all' }).click();
    await tools.getByText('View links and bookmarks').click();
    const viewName = tools.getByRole('textbox', { name: 'View name' });
    await viewName.fill('My view');
    await tools.getByRole('button', { name: 'Save view' }).click();
    const saved = page.url();
    await viewName.fill('Renamed');
    await tools.getByRole('button', { name: 'Rename' }).click();
    await tools.getByRole('button', { name: 'Renamed' }).click();
    assert.equal(page.url(), saved);
    await tools.getByRole('button', { name: 'Delete' }).click();
    await tools.getByText('No saved views for this catalog version.').waitFor();
  }
  if (staticUrl) {
    await page.goto(staticUrl);
    await page.getByRole('button', { name: 'Open journeys JSON' }).waitFor();
    const corrupt = page.locator('#journey-file');
    await corrupt.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await page.locator('#scenario-nav .catalog-error').waitFor();
    const catalog = page.locator('#catalog-file');
    await catalog.setInputFiles({ name: 'invalid.yaml', mimeType: 'application/yaml', buffer: Buffer.from('invalid') });
    await page.locator('#catalog-error').waitFor();
    await page.locator('#scenario-nav').getByRole('button', { name: 'Create order' }).waitFor();
    const response = await page.request.get(new URL('catalogs/workspace.yaml', staticUrl).href);
    await catalog.setInputFiles({ name: 'workspace.yaml', mimeType: 'application/yaml', buffer: await response.body() });
    await page.getByText('No journeys attached.').waitFor();
    assert.equal(await page.locator('#scenario-nav').getByRole('button', { name: 'Create order' }).count(), 0);
    await page.goto(`${staticUrl}?manifest=`);
    await page.getByRole('heading', { name: 'No manifest open' }).waitFor();
    const bundle = await page.request.get(new URL('journeys.json', staticUrl).href);
    const bytes = await bundle.body();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/journeys.json', async route => { await gate; await route.fulfill({ contentType: 'application/json', body: bytes }); });
    await page.goto(staticUrl);
    await page.locator('#open-catalog:enabled').waitFor();
    await catalog.setInputFiles({ name: 'workspace.yaml', mimeType: 'application/yaml', buffer: await response.body() });
    await page.waitForFunction(() => !document.querySelector('#open-catalog').disabled && !document.querySelector('#components').textContent.includes('customer-service'));
    assert.equal(await page.locator('#catalog-error').isVisible(), false);
    const completed = page.waitForResponse('**/journeys.json');
    release();
    await (await completed).finished();
    await page.getByText('No journeys attached.').waitFor();
    await page.unroute('**/journeys.json');
    const blocked = await page.context().newPage();
    await blocked.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('Unavailable'); } }));
    await blocked.goto(staticUrl);
    await blocked.getByText('View links and bookmarks').click();
    await blocked.getByText('Storage unavailable. Views are kept in this tab only.').waitFor();
    await blocked.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
  try {
    for (const url of process.argv.slice(2)) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await frontendRoute(page, url);
      await frontendImports(page, url, process.env.COMMERCE_CATALOG);
      if (process.env.EXPLORER_RESEARCH) await researchRoute(page, url, url.includes('/explorer-') ? url : undefined);
      await context.close();
      console.log(`Frontend route passed: ${url}`);
    }
  } finally { await browser.close(); }
}