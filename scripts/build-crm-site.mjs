import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { browserModule, browserModules } from '../src/browser-assets.ts';
import { mergeCatalogs } from '../src/catalog.ts';
import { validateEvidence } from '../src/evidence.ts';
import { edgeId, loadSnapshot } from '../src/snapshot.ts';
import { encodeCatalogYaml, parseCatalogYaml, writeGeneratedCatalog } from '../src/yaml.ts';
import { scenarios } from '../examples/crm/journeys.mjs';
import { cedarDemo } from './cedar-materials.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const text = file => readFile(file, 'utf8');
const digest = value => createHash('sha256').update(value).digest('hex');
const cedarRevision = '1ccea8fdf2072cdcda882874d57611047e7c0a86';

export async function buildCrmSite(output, inputs, sourceRoot, revisionInfo) {
  const example = join(project, 'examples/crm');
  const repositories = ['workspace', 'core', 'integrations'];
  const sources = inputs ? inputs.map(input => input.yaml) : await Promise.all(repositories.map(name => text(join(example, `${name}.yaml`))));
  const { entities } = await mergeCatalogs(await Promise.all(sources.map(source => parseCatalogYaml(source))));
  const equalPath = require.resolve('ajv/dist/runtime/equal');
  const deepEqual = createRequire(equalPath).resolve('fast-deep-equal');
  await cp(join(project, 'viewer'), output, { recursive: true });
  const yaml = dirname(require.resolve('yaml/package.json'));
  await mkdir(join(output, 'vendor'));
  await mkdir(join(output, 'catalogs'));
  await cp(join(yaml, 'browser'), join(output, 'vendor/yaml'), { recursive: true });
  await Promise.all([
    ...repositories.map((name, index) => writeFile(join(output, 'catalogs', `${name}.yaml`), sources[index], { flag: 'wx' })),
    writeFile(join(output, 'vendor/yaml-LICENSE'), await text(join(yaml, 'LICENSE'))),
    writeFile(join(output, 'vendor/ajv-LICENSE'), await text(join(dirname(require.resolve('ajv/package.json')), 'LICENSE'))),
    writeFile(join(output, 'vendor/fast-deep-equal-LICENSE'), await text(join(dirname(deepEqual), 'LICENSE'))),
    ...browserModules.map(async name => writeFile(join(output, name), await browserModule(name))),
    writeFile(join(output, 'package.json'), '{"private":true,"type":"module"}\n'),
    writeFile(join(output, '.nojekyll'), ''),
    cp(join(project, 'catalog.schema.json'), join(output, 'catalog.schema.json')),
    writeGeneratedCatalog(join(output, 'combined.yaml'), await encodeCatalogYaml(entities)),
    writeFile(join(output, 'index.html'), (await text(join(project, 'viewer/index.html')))
      .replace('  <title>Architecture Explorer</title>', `  <title>Cedar CRM | Architecture Explorer</title>\n  <meta name="default-manifest" content="combined.yaml">\n  <meta name="default-journeys" content="journeys.json">${sourceRoot ? '\n  <meta name="demo-materials" content="demo.json">' : ''}\n  <meta name="example-after" content="after.yaml">\n  <meta name="example-evidence" content="runtime.json">`)
      .replace('<h1>Architecture Explorer</h1>', '<h1>Cedar CRM</h1>')),
  ]);
  const snapshotPath = join(output, 'snapshot.json');
  await writeFile(snapshotPath, JSON.stringify({ version: '0.1', scenarios, inputs: repositories.map((repository, index) => ({
    file: `catalogs/${repository}.yaml`, repository, workingTree: inputs?.[index].workingTree ?? false, revision: inputs?.[index].revision ?? cedarRevision, sha256: digest(sources[index]),
  })) }, null, 2));
  const snapshot = await loadSnapshot(snapshotPath);
  const catalogId = digest(await text(join(output, 'combined.yaml')));
  await writeFile(join(output, 'demo.json'), JSON.stringify(await cedarDemo(snapshot, catalogId, sourceRoot, revisionInfo), null, 2));
  await writeFile(join(output, 'journeys.json'), JSON.stringify({ version: '0.1', catalogId,
    scenarios: snapshot.scenarios.map(entry => ({ ...entry, steps: entry.steps.map(({ edge, ...rest }) => ({ ...rest, edgeId: edgeId(edge) })) })) }, null, 2));
  const next = structuredClone(entities).filter(entity => entity.metadata.name !== 'order-details');
  const basket = next.find(entity => entity.metadata.name === 'shopping-basket');
  basket.spec.dependsOn.push('component:demo/design-system');
  basket.spec.architecture.interactions.push({ type: 'uses', target: 'component:demo/design-system', provenance: 'declared' });
  const discount = next.find(entity => entity.metadata.name === 'discount-preview');
  discount.spec.owner = 'group:demo/customers-ui';
  discount.spec.architecture.interactions.find(edge => edge.target === 'api:demo/customer-api').operations[0].response.usedFields = ['tier', 'status'];
  const loyalty = next.find(entity => entity.metadata.name === 'loyalty-information');
  const nextYaml = await encodeCatalogYaml(next);
  loyalty.spec.architecture.source = { path: 'after.yaml', line: nextYaml.slice(0, nextYaml.indexOf('  name: loyalty-information')).split('\n').length };
  const observation = validateEvidence(JSON.parse(await text(join(example, 'runtime.json'))));
  await Promise.all([writeGeneratedCatalog(join(output, 'after.yaml'), await encodeCatalogYaml(next)),
    writeFile(join(output, 'runtime.json'), JSON.stringify(observation, null, 2))]);
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  const demo = join(project, '.demo');
  await mkdir(demo, { recursive: true });
  const output = values.output ? resolve(values.output) : await mkdtemp(join(demo, 'crm-site-'));
  if (values.output) await mkdir(output);
  console.log(`Static CRM viewer: ${await buildCrmSite(output)}`);
}