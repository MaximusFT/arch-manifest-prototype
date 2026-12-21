import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';

const [url, file] = process.argv.slice(2);
if (!url || !file) throw new Error('Usage: node scripts/benchmark-explorer.mjs <loopback-view-url> <load.yaml>');
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Benchmark requires loopback.');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
const samples = [];
try {
  for (let index = 0; index <= 5; index++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => { if (!response.ok()) errors.push(`${response.status()} ${new URL(response.url()).pathname}`); });
      const afterPaint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const timed = async operation => {
        const start = performance.now();
        await operation();
        await afterPaint();
        return Math.round(performance.now() - start);
      };
      const sample = {};
      sample.open = await timed(async () => {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.locator('#open-catalog:enabled').waitFor();
        await page.locator('#catalog-count').getByText('567 entities').waitFor();
      });
      const search = page.getByRole('searchbox', { name: 'Search catalog' });
      sample.search = await timed(async () => {
        await search.fill('service-099');
        await page.locator('#components').getByRole('button', { name: 'component:load/service-099', exact: true }).waitFor();
      });
      await search.fill('');
      const tools = page.locator('#research-tools');
      await tools.getByText('Filters', { exact: true }).click();
      sample.filter = await timed(async () => {
        await tools.locator('[data-filter=owner]').selectOption('group:load/platform');
        await tools.getByText('Filters (1 active)', { exact: true }).waitFor();
      });
      await tools.getByRole('button', { name: 'Reset all' }).click();
      await page.locator('#frontend-mode').click();
      const client = page.locator('#frontend-panel');
      sample.expand = await timed(async () => {
        await client.getByRole('button', { name: 'Toggle workspace-000' }).click();
        await client.locator('.client-row [data-client-ref="component:load/page-000"]').waitFor();
      });
      await client.getByRole('button', { name: 'Expand all' }).click();
      assert.equal(await client.locator('.client-row').count(), 116);
      await search.fill('api:load/http-000');
      await page.locator('#components').getByRole('button', { name: 'api:load/http-000', exact: true }).click();
      sample.impact = await timed(async () => {
        await page.locator('#inspector').getByRole('button', { name: 'Analyze impact', exact: true }).click();
        await page.locator('#analysis-panel').getByText(/^175 direct/).waitFor();
      });
      assert.deepEqual(errors, []);
      if (index > 0) samples.push(sample);
      else console.log(`Warm-up (ms): ${JSON.stringify(sample)}`);
    } finally { await context.close(); }
  }
  const measurements = Object.fromEntries(Object.keys(samples[0]).map(key => {
    const values = samples.map(sample => sample[key]).sort((left, right) => left - right);
    return [key, { samples: samples.map(sample => sample[key]), median: values[2], max: values[4] }];
  }));
  console.log(JSON.stringify({ browser: `${process.env.BROWSER_CHANNEL ?? 'chromium'} ${browser.version()}`, os: `${platform()} ${release()} (${arch()})`,
    cpu: cpus()[0]?.model, logicalCpus: cpus().length, memoryGiB: totalmem() / 1024 ** 3, bytes: (await stat(file)).size, units: 'ms', measurements }, null, 2));
} finally { await browser.close(); }