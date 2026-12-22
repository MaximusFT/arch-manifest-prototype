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
    if (width === 1440) {
      await page.getByText('Filters', { exact: true }).click();
      await page.locator('[data-filter=owner]').selectOption('group:demo/orders-ui');
      await panel.getByText(/3 of 3 blocks hidden/).waitFor();
      await panel.getByRole('button', { name: 'Reset filters' }).click();
      assert.equal(await panel.locator('.page-block').count(), 3);
      await page.getByText('Filters', { exact: true }).click();
      // Return to the unfiltered page before checking browser history.
      await page.goBack();
      await page.goBack();
    }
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
    assert.equal(await panel.evaluate(element => element.scrollTop), 0);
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
  const backend = component('backend', 'alpha', 'service');
  backend.metadata.description = '<b>Literal fixture text</b>';
  await load(stream([backend]));
  await panel.getByText('No website, microfrontend or page in this manifest.').waitFor();
  await nav.getByRole('button', { name: 'backend' }).click();
  await page.locator('#inspector').getByText('<b>Literal fixture text</b>', { exact: true }).waitFor();
  assert.equal(await page.locator('#inspector b').count(), 0);
  await page.evaluate(() => {
    const query = new URLSearchParams(location.hash.slice(1));
    query.set('scope', 'component:demo/place-order');
    query.set('node', 'component:demo/place-order');
    location.hash = query.toString();
  });
  await page.locator('#inspector').getByText('Some selections are unavailable. Open the matching manifest or return to Architecture.').waitFor();
  assert.equal(await page.locator('#inspector').getByRole('button', { name: 'Analyze impact', exact: true }).count(), 0);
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
    await page.locator('#frontend-mode').click();
    const linked = await page.context().newPage();
    await linked.goto(page.url());
    await linked.getByText(/Open the original local manifest/).waitFor();
    await linked.locator('#catalog-file').setInputFiles({ name: 'workspace.yaml', mimeType: 'application/yaml', buffer: await response.body() });
    await linked.locator('#frontend-panel .client-row').first().waitFor();
    await linked.close();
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
    assert.doesNotMatch(await page.locator('#components').textContent(), /customer-service/);
    await page.locator('#frontend-mode').click();
    await page.locator('#frontend-panel .client-row').first().waitFor();
    await page.unroute('**/journeys.json');
    const blocked = await page.context().newPage();
    await blocked.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('Unavailable'); } }));
    await blocked.goto(staticUrl);
    await blocked.getByText('View links and bookmarks').click();
    await blocked.getByText('Storage unavailable. Views are kept in this tab only.').waitFor();
    await blocked.close();
    return { importedAfterDelayedJourneys: true };
  }
  return { importedAfterDelayedJourneys: false };
}

async function graphRoute(page, url) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${url}#scope=component:demo/create-order-page`);
  const graph = page.locator('#graph');
  await graph.locator('[aria-label="product-selector"]').click();
  assert.equal(await graph.locator('.graph-edge.is-related').count(), 4);
  assert.ok(await graph.locator('.graph-edge.is-dimmed').count() > 0);
  for (const tone of ['state', 'module', 'page', 'api', 'library']) assert.ok(await graph.locator(`[data-tone="${tone}"]`).count());
  const camera = await graph.getAttribute('viewBox');
  await page.getByRole('button', { name: 'Fit selection' }).click();
  assert.notEqual(await graph.getAttribute('viewBox'), camera);
  await page.locator('#scenario-nav').getByRole('button', { name: 'Create order' }).click();
  const next = page.locator('#inspector').getByRole('button', { name: 'Next', exact: true });
  await next.click();
  const positions = () => graph.locator('.graph-node').evaluateAll(nodes => nodes.map(node => [node.ariaLabel, node.getAttribute('transform')]));
  const second = await positions();
  await next.click();
  assert.deepEqual(await positions(), second);
  assert.equal(second.length, 3);
  assert.equal(await graph.locator('.graph-edge').count(), 2);
  const ends = await graph.locator('.edge-path').evaluateAll(paths => paths.map(path => {
    const point = path.getPointAtLength(path.getTotalLength());
    return [point.x, point.y];
  }));
  assert.notDeepEqual(ends[0], ends[1]);
  await graph.locator('[aria-label="shopping-basket reads basket-store"][aria-pressed=true]').waitFor();
  await page.locator('#journey-context').getByText(/product-selector.*writes.*basket-store/).waitFor();
  await page.getByRole('button', { name: 'Exit journey' }).click();
  await page.locator('#frontend-mode').click();
  const client = page.locator('#frontend-panel');
  await client.getByRole('button', { name: 'Collapse groups' }).click();
  const layer = client.getByLabel('Frontend dependencies');
  await layer.selectOption('shared');
  await client.getByRole('button', { name: 'Show diagram' }).click();
  await page.reload();
  await client.getByRole('button', { name: 'Show list' }).click();
  assert.equal(await layer.inputValue(), 'shared');
  assert.equal(await client.getByRole('button', { name: 'Toggle order-desk' }).getAttribute('aria-expanded'), 'false');
}

export async function impactDepthRoute(page, url, { imported = false } = {}) {
  const cedar = new URL(url);
  cedar.hash = '';
  if (imported || new URLSearchParams(new URL(page.url()).hash.slice(1)).has('catalog')) {
    await page.evaluate(() => {
      const state = new URLSearchParams(location.hash.slice(1));
      state.set('node', 'component:demo/place-order');
      location.hash = state.toString();
    });
    await page.locator('#inspector').getByText('Some selections are unavailable. Open the matching manifest or return to Architecture.').waitFor();
    assert.equal(await page.locator('#inspector').getByRole('heading', { name: 'place-order', exact: true }).count(), 0);
    await page.goto(cedar.href);
    await page.locator('#scenario-nav').getByRole('button', { name: 'Create order', exact: true }).waitFor();
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const ref = 'component:demo/place-order';
    cedar.hash = new URLSearchParams({ scope: ref, node: ref }).toString();
    await page.goto(cedar.href);
    await page.locator('#inspector').getByRole('heading', { name: 'place-order', exact: true }).waitFor();
    await page.locator('#inspector').getByRole('button', { name: 'Analyze impact', exact: true }).click();
    const panel = page.locator('#analysis-panel');
    const depth = panel.getByRole('combobox', { name: 'Impact depth' });
    await depth.selectOption('1');
    await panel.getByText('order-service → place-order', { exact: true }).waitFor();
    assert.equal(await panel.locator('.impact-path').count(), 3);
    assert.equal(await panel.getByText('order-confirmation via order-api → order-service → place-order', { exact: true }).count(), 0);
    await panel.getByRole('button', { name: 'Show step 2', exact: true }).press('Enter');
    assert.equal(await depth.inputValue(), '2');
    assert.equal(await depth.evaluate(element => element === document.activeElement), true);
    await panel.getByText('order-confirmation via order-api → order-service → place-order', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
}

export async function analyticsRoute(page, url, fixtures, commercePath, state = {}) {
  await impactDepthRoute(page, url, state);
  const fromSite = async name => (await page.request.get(new URL(name, fixtures).href)).body();
  const upload = (locator, name, buffer) => locator.setInputFiles({ name, mimeType: name.endsWith('.json') ? 'application/json' : 'application/yaml', buffer });
  for (const width of [1440, 390]) {
    const requests = [];
    const track = request => requests.push([request.method(), new URL(request.url()).origin]);
    page.on('request', track);
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    const panel = page.locator('#analysis-panel');
    const client = page.locator('#frontend-panel');
    const inspector = page.locator('#inspector');
    await page.goto(url);
    await page.locator('#frontend-mode').click();
    await client.locator('.client-row').filter({ hasText: 'create-order-page' }).getByRole('button', { name: 'Open page view' }).click();
    await client.locator('.page-block').filter({ hasText: 'discount-preview' }).getByRole('button', { name: /calls · customer-api/ }).click();
    await inspector.getByRole('button', { name: 'Analyze response.tier', exact: true }).press('Enter');
    await panel.getByText(/3 direct · .*2 pages · 2 owner groups/).waitFor();
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.locator('#analysis-panel').getByText(/3 direct · .*2 pages · 2 owner groups/).waitFor();
    assert.equal(await other.getByLabel('Impact field').inputValue(), '["response","tier"]');
    await other.close();
    await panel.locator('[data-impact-status=used] summary').filter({ hasText: 'loyalty-information' }).click();
    await panel.getByRole('button', { name: 'component:demo/loyalty-information · calls · api:demo/customer-api', exact: true }).click();
    await page.locator('#view-title').getByText('Page: customer-profile-page').waitFor();
    await inspector.getByRole('button', { name: 'Analyze response.tier', exact: true }).waitFor();
    const journeys = page.locator('#scenario-nav');
    await journeys.getByRole('button', { name: 'Create order', exact: true }).click();
    const step = inspector.getByRole('combobox', { name: 'Journey step' });
    for (let index = 1; index < 17; index++) await step.selectOption(String(index));
    await inspector.getByText('Condition: Only when notifications are enabled').waitFor();
    await inspector.getByRole('button', { name: 'Exit journey' }).click();
    await page.locator('#changes-mode').click();
    await panel.getByRole('button', { name: 'Use current for After' }).click();
    await panel.getByText('No changes between these versions.').waitFor();
    const after = panel.locator('input[aria-label="Open After"]');
    await upload(after, 'after.yaml', await fromSite('after.yaml'));
    await panel.getByText('− removed · component:demo/order-details', { exact: true }).click();
    await panel.getByRole('button', { name: 'Analyze impact (Before)', exact: true }).click();
    assert.equal(await panel.getByRole('combobox', { name: 'Impact subject' }).inputValue(), 'component:demo/order-details');
    await panel.getByRole('button', { name: 'Back to previous view' }).click();
    await panel.locator('[data-change=source-only] summary').filter({ hasText: 'component:demo/loyalty-information' }).first().waitFor();
    await panel.getByRole('button', { name: 'Swap sides' }).click();
    await panel.getByText('+ added · component:demo/order-details', { exact: true }).waitFor();
    await upload(after, 'broken.yaml', Buffer.from('*not-an-alias'));
    await panel.getByRole('alert').waitFor();
    await panel.getByText('+ added · component:demo/order-details', { exact: true }).waitFor();
    await page.locator('#runtime-mode').click();
    const evidence = panel.locator('input[aria-label="Open evidence JSON"]');
    await upload(evidence, 'runtime.json', await fromSite('runtime.json'));
    for (const status of ['confirmed', 'undeclared', 'not_observed', 'unresolved']) await panel.locator(`[data-runtime-status=${status}]`).waitFor();
    await panel.getByText('unknown-target', { exact: true }).waitFor();
    await panel.getByRole('combobox', { name: 'Runtime status' }).selectOption('unresolved');
    assert.equal(await panel.locator('[data-runtime-status]').count(), 1);
    await panel.getByRole('button', { name: 'Show runtime diagram' }).click();
    await page.locator('#graph [data-runtime-status=undeclared]').waitFor();
    await panel.getByRole('button', { name: 'Clear runtime' }).click();
    await panel.getByText(/No observed evidence loaded/).waitFor();
    await upload(evidence, 'broken.json', Buffer.from('{"version":"999"}'));
    await panel.getByRole('alert').waitFor();
    assert.ok(requests.every(([method, origin]) => method === 'GET' && origin === new URL(url).origin), JSON.stringify(requests.filter(([method, origin]) => method !== 'GET' || origin !== new URL(url).origin)));
    page.off('request', track);
    if (commercePath) {
      await upload(page.locator('#catalog-file'), 'commerce.yaml', await readFile(commercePath));
      await page.getByText('No journeys attached.').waitFor();
      assert.equal(await panel.isVisible(), false);
      await page.locator('#changes-mode').click();
      await panel.getByText('After: Not loaded').waitFor();
      await page.locator('#runtime-mode').click();
      await upload(evidence, 'commerce-evidence.json', await readFile(new URL('../examples/commerce/arch.evidence.json', import.meta.url)));
      await panel.locator('[data-runtime-status=confirmed]').waitFor();
      await panel.locator('[data-runtime-status=undeclared]').waitFor();
      await panel.locator('[data-runtime-status=unresolved]').waitFor();
      assert.equal(await panel.locator('[data-runtime-status=not_observed]').count(), 0);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
  try {
    const destinations = [];
    const args = process.argv.slice(2);
    for (let index = 0; index < args.length; index++) {
      const kind = args[index];
      if (kind === '--static' || kind === '--node') {
        const url = args[++index];
        if (!url || url.startsWith('--')) throw new Error(`${kind} requires a viewer URL`);
        destinations.push({ url, staticSite: kind === '--static' });
      } else if (kind.startsWith('--')) throw new Error(`Unknown browser route type: ${kind}`);
      else destinations.push({ url: kind, staticSite: false });
    }
    for (const { url, staticSite } of destinations) {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await graphRoute(page, url);
      await frontendRoute(page, url);
      await frontendImports(page, url, process.env.COMMERCE_CATALOG);
      if (process.env.EXPLORER_FIXTURES_URL) await impactDepthRoute(page, url);
      if (process.env.EXPLORER_RESEARCH) {
        const state = await researchRoute(page, url, staticSite ? url : undefined);
        if (staticSite) {
          assert.equal(state.importedAfterDelayedJourneys, true);
          console.log(`Static import after delayed Journeys verified: ${url}`);
        }
        if (process.env.EXPLORER_FIXTURES_URL) await analyticsRoute(page, url, staticSite ? url : process.env.EXPLORER_FIXTURES_URL, process.env.COMMERCE_CATALOG, { imported: state.importedAfterDelayedJourneys });
      } else if (process.env.EXPLORER_FIXTURES_URL) await analyticsRoute(page, url, staticSite ? url : process.env.EXPLORER_FIXTURES_URL, process.env.COMMERCE_CATALOG);
      await context.close();
      console.log(`Frontend route passed: ${url}`);
    }
  } finally { await browser.close(); }
}
