import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const root = resolve(process.argv[2] ?? '.demo/pages/site');
const prefix = '/arch-manifest-prototype/';
const images = process.env.CEDAR_SCREENSHOTS;
if (images) await mkdir(images, { recursive: true });
const content = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.yaml': 'text/plain', '.svg': 'image/svg+xml' };
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    if (request.method !== 'GET' || !path.startsWith(prefix)) throw new Error('Outside static site');
    const file = resolve(root, path.slice(prefix.length) || 'index.html');
    if (!file.startsWith(`${root}${sep}`)) throw new Error('Outside static site');
    const body = await readFile(file);
    response.writeHead(200, { 'Content-Type': content[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}${prefix}`;
try {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
  try {
    for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`); });
      page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
      page.on('request', request => { if (!request.url().startsWith(url) || request.method() !== 'GET') errors.push(`Unexpected request: ${request.method()} ${request.url()}`); });
      const screenshot = async name => { if (images) await page.screenshot({ path: `${images}/${width}-${name}.png`, animations: 'disabled' }); };
      const overview = page.locator('#demo-overview');
      const inspector = page.locator('#inspector');
      const analysis = page.locator('#analysis-panel');
      const present = page.locator('#presentation');
      const goto = route => page.goto(`${url}#${new URLSearchParams(route)}`);
      await page.goto(url);
      await overview.getByRole('heading', { name: 'Cedar CRM' }).waitFor();
      await screenshot('overview');
      assert.deepEqual(await overview.locator('dd').allTextContents(), ['3', '52', '88', '8', '3']);
      const click = name => page.getByRole('button', { name, exact: true }).click();
      await click('Start guided tour');
      const frames = [
        ['Select products', 'product-selector calls catalog-api', 'product-selector writes basket-store', 'shopping-basket reads basket-store'],
        ['Calculate discount', 'discount-preview reads selected-customer', 'discount-preview calls customer-api', 'discount-preview calls pricing-api'],
        ['Submit order', 'order-confirmation reads basket-store', 'order-confirmation calls order-api', 'order-service provides order-api', 'order-service depends-on place-order'],
        ['Process purchase', 'place-order calls customer-api', 'place-order calls catalog-api', 'place-order writes order-db', 'place-order publishes purchase-events'],
        ['Notify and analyze', 'place-order publishes purchase-events', 'purchase-analytics subscribes purchase-events', 'order-notifier subscribes purchase-events', 'order-notifier calls sms-api'],
      ];
      for (const [index, [title, ...expected]] of frames.entries()) {
        await present.getByRole('heading', { name: title }).waitFor();
        const actual = await page.locator('#graph .graph-edge').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
        assert.deepEqual(actual, expected, title);
        await screenshot('business-' + index);
        await click(index === frames.length - 1 ? 'Next: order screen' : 'Next');
      }
      await page.locator('.demo-mockup [aria-pressed=true]').filter({ hasText: 'Discount preview' }).waitFor();
      await click('Next: field impact');
      await analysis.getByLabel('Impact depth').selectOption('3');
      await click('Next: trace the code');
      await page.reload();
      await analysis.getByRole('heading', { name: 'YAML' }).waitFor();
      await click('Back to field impact');
      assert.equal(await analysis.getByLabel('Impact depth').inputValue(), '3');
      assert.equal(await page.getByRole('button', { name: 'Back to previous view' }).count(), 1);
      await click('Next: trace the code');
      await click('Finish tour');
      await overview.waitFor();
      for (const [label, expected] of [[/How does order/, /Step 1 of 17/], [/What depends/, /order-confirmation/], [/Where does/, /UpsertAccount/]]) {
        await overview.getByRole('button', { name: label }).click();
        await page.locator('#workspace').getByText(expected).first().waitFor({ state: 'attached' });
        await page.goBack(); await overview.waitFor();
      }
      await overview.getByRole('button', { name: 'Architecture', exact: true }).click();
      const edge = page.locator('#graph .graph-edge').first();
      await edge.waitFor();
      assert.ok(await page.locator('#canvas-controls').evaluate(element => element.getBoundingClientRect().bottom <= innerHeight));
      await screenshot('architecture');
      if (width >= 1280) {
        const metrics = await page.locator('#graph').evaluate(svg => {
          const minFont = selector => Math.min(...Array.from(svg.querySelectorAll(selector), el =>
            parseFloat(getComputedStyle(el).fontSize) * el.getScreenCTM().a));
          const boxes = Array.from(svg.querySelectorAll('.edge-pill, .node-body'), el => el.getBoundingClientRect());
          boxes.push(document.querySelector('#canvas-controls').getBoundingClientRect());
          const overlap = boxes.some((a, i) => boxes.slice(i + 1).some(b =>
            a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
          return { names: minFont('.node-name'), links: minFont('.edge-label'), overlap };
        });
        assert.ok(metrics.names >= 14 && metrics.links >= 11 && !metrics.overlap, JSON.stringify(metrics));
      }
      await edge.press('Enter');
      assert.equal(await page.locator('#graph .graph-edge[aria-pressed=true]').count(), 1);
      await screenshot('inspector');
      await goto({ mode: 'frontend', root: 'component:demo/order-desk' });
      await page.getByRole('combobox', { name: 'Frontend root' }).waitFor();
      await screenshot('frontend');
      await goto({ mode: 'page', page: 'component:demo/create-order-page', root: 'component:demo/order-desk', preview: 'ui' });
      const preview = page.locator('.demo-mockup');
      await preview.getByRole('button', { name: /Discount preview/ }).press('Enter');
      await inspector.getByText('discount-preview', { exact: true }).waitFor();
      await screenshot('order');
      await page.getByRole('button', { name: 'Show frontend diagram' }).click();
      await page.locator('#graph .graph-node[aria-label="discount-preview"][aria-pressed=true]').waitFor();
      await page.getByRole('button', { name: 'Show list' }).click();
      await page.locator('#frontend-panel [title="component:demo/discount-preview"][aria-pressed=true]').waitFor();
      await page.goBack();
      await preview.getByRole('button', { name: /Discount preview/, pressed: true }).waitFor();
      await goto({ mode: 'page', page: 'component:demo/customer-profile-page', root: 'component:demo/customer-desk', preview: 'ui' });
      await preview.getByRole('button', { name: /Loyalty information/ }).press('Enter');
      await inspector.getByText('loyalty-information', { exact: true }).waitFor();
      await goto({ journey: 'create-order', step: 1, preview: 'ui' });
      await preview.getByRole('button', { name: /Product selection/, pressed: true }).waitFor();
      await screenshot('step2');
      await inspector.getByRole('button', { name: 'Next', exact: true }).click();
      await preview.getByRole('button', { name: /Shopping basket/, pressed: true }).waitFor();
      await screenshot('step3');
      await goto({ journey: 'create-order', step: 1, present: 1, level: 'technical' });
      const activeRelation = page.locator('#graph .graph-edge[aria-pressed=true]');
      await activeRelation.filter({ has: page.locator('text', { hasText: /^writes$/ }) }).waitFor();
      const basketNodes = ['product-selector', 'basket-store', 'shopping-basket'].map(name => page.locator(`#graph .graph-node[aria-label="${name}"]`));
      const positions = () => Promise.all(basketNodes.map(node => node.getAttribute('transform')));
      const stepTwo = await positions();
      await present.locator('h3').press('ArrowRight');
      await activeRelation.filter({ has: page.locator('text', { hasText: /^reads$/ }) }).waitFor();
      assert.deepEqual(await positions(), stepTwo);
      assert.equal(await page.locator('#graph .graph-edge[aria-label*="product-selector"][aria-label*="shopping-basket"]').count(), 0);
      await present.locator('h3').press('Escape');
      await inspector.getByText(/Step 3 of 17/).waitFor();
      await goto({ journey: 'create-order', step: 14, present: 1 });
      await present.getByRole('heading', { name: 'Notify and analyze' }).waitFor();
      assert.equal(await page.locator('#graph .graph-edge[aria-label*="subscribes"]').count(), 2);
      await present.getByRole('button', { name: 'Technical' }).click();
      const selection = present.getByRole('combobox');
      for (let step = 0; step < 17; step++) { await selection.selectOption(String(step)); assert.equal(await selection.inputValue(), String(step)); }
      await screenshot('present');
      await present.getByRole('button', { name: 'Explore this step' }).click();
      await inspector.getByText(/Step 17 of 17/).waitFor();
      await goto({ impact: 'api:demo/customer-api', operation: 'GetCustomer', response: 'tier', question: 1 });
      await page.locator('#demo-answer').waitFor();
      await page.reload();
      await page.locator('#demo-answer').waitFor();
      await analysis.getByRole('heading', { name: 'What happens if we remove Customer.tier?' }).waitFor();
      assert.equal(await analysis.locator('[data-impact-status=used]').count(), 3);
      await analysis.locator('[data-impact-status=selected-not-used]').filter({ hasText: 'customer-results' }).waitFor();
      await screenshot('impact');
      await analysis.getByRole('button', { name: 'Source: Customer Results' }).click();
      await analysis.getByText(/return customer\.displayName;/).waitFor();
      await analysis.getByRole('button', { name: 'Back to field impact' }).click();
      await analysis.getByRole('button', { name: 'Source: Discount Preview' }).click();
      await analysis.getByText(/pricing\.estimate\(tier, basket\.read\(\)\)/).waitFor();
      await screenshot('source');
      await page.locator('#frontend-mode').click();
      await page.locator('#frontend-panel').waitFor();
      assert.equal(await page.locator('.source-flow').count(), 0);
      await page.goBack();
      await analysis.getByRole('button', { name: 'Open declared relation' }).click();
      await inspector.getByText('GetCustomer', { exact: true }).waitFor();
      await page.locator('#catalog-file').setInputFiles(`${root}/catalogs/workspace.yaml`);
      await page.getByText('No journeys attached.').waitFor();
      await page.getByRole('heading', { level: 1, name: 'Architecture Explorer' }).waitFor();
      assert.equal(await overview.isVisible(), false);
      assert.equal(await preview.count(), 0);
      assert.equal(await page.locator('.source-flow').count(), 0);
      await page.getByRole('button', { name: 'Cedar overview' }).click();
      await overview.waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      console.log(`Cedar Pages routes: ${width}×${height}`);
      await page.close();
    }
    const stale = await browser.newPage();
    await stale.route('**/demo.json', async route => {
      const data = JSON.parse(await readFile(`${root}/demo.json`, 'utf8'));
      await route.fulfill({ json: { ...data, catalogId: '0'.repeat(64) } });
    });
    const response = stale.waitForResponse('**/demo.json');
    await stale.goto(url);
    await (await response).finished();
    await stale.locator('#graph .graph-node').first().waitFor();
    await stale.getByRole('heading', { level: 1, name: 'Architecture Explorer' }).waitFor();
    assert.equal(await stale.locator('#demo-overview').isVisible(), false);
    assert.equal(await stale.locator('#demo-home').isVisible(), false);
    await stale.close();
  } finally { await browser.close(); }
} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }