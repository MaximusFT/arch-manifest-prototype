import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Ajv } from 'ajv';
import standalone from 'ajv/dist/standalone/index.js';
import ts from 'typescript';
import { mergeCatalogs } from '../src/catalog.ts';
import { edgeId, loadSnapshot } from '../src/snapshot.ts';
import { encodeCatalogYaml, parseCatalogYaml, writeGeneratedCatalog } from '../src/yaml.ts';
import { scenarios } from '../examples/crm/journeys.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const text = file => readFile(file, 'utf8');
const digest = value => createHash('sha256').update(value).digest('hex');
const cedarRevision = '1ccea8fdf2072cdcda882874d57611047e7c0a86';

export async function buildCrmSite(output) {
  const example = join(project, 'examples/crm');
  const repositories = ['workspace', 'core', 'integrations'];
  const sources = await Promise.all(repositories.map(name => text(join(example, `${name}.yaml`))));
  const { entities } = await mergeCatalogs(await Promise.all(sources.map(source => parseCatalogYaml(source))));
  const ajv = new Ajv({ strict: false, code: { source: true, esm: true } });
  const compiled = standalone(ajv, ajv.compile(JSON.parse(await text(join(project, 'catalog.schema.json')))));
  const equalPath = require.resolve('ajv/dist/runtime/equal');
  const deepEqual = createRequire(equalPath).resolve('fast-deep-equal');
  const runtime = await Promise.all([
    ['ajv/dist/runtime/ucs2length', require.resolve('ajv/dist/runtime/ucs2length')],
    ['ajv/dist/runtime/equal', equalPath],
    ['fast-deep-equal', deepEqual],
  ].map(async ([name, file]) => `${JSON.stringify(name)}: (module, exports, require) => {\n${(await text(file)).replace(/^\/\/# sourceMappingURL=.*$/gm, '')}\n}`));
  const modules = `const factories = {${runtime.join(',\n')}};\nconst cache = new Map();\nfunction require(name) {\n  if (!cache.has(name)) {\n    const module = { exports: {} };\n    factories[name](module, module.exports, require);\n    cache.set(name, module.exports);\n  }\n  return cache.get(name);\n}\n`;
  const compiledProjection = ts.transpileModule(await text(join(project, 'src/projection.ts')), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  await cp(join(project, 'viewer'), output, { recursive: true });
  const yaml = dirname(require.resolve('yaml/package.json'));
  await mkdir(join(output, 'vendor'));
  await cp(join(yaml, 'browser'), join(output, 'vendor/yaml'), { recursive: true });
  await Promise.all([
    cp(example, join(output, 'catalogs'), { recursive: true, filter: file => file === example || /\/(workspace|core|integrations)\.yaml$/.test(file.replaceAll('\\', '/')) }),
    writeFile(join(output, 'vendor/yaml-LICENSE'), await text(join(yaml, 'LICENSE'))),
    writeFile(join(output, 'vendor/ajv-LICENSE'), await text(join(dirname(require.resolve('ajv/package.json')), 'LICENSE'))),
    writeFile(join(output, 'vendor/fast-deep-equal-LICENSE'), await text(join(dirname(deepEqual), 'LICENSE'))),
    writeFile(join(output, 'catalog-validator.js'), `${modules}${compiled}`),
    writeFile(join(output, 'projection.js'), compiledProjection),
    writeFile(join(output, 'package.json'), '{"private":true,"type":"module"}\n'),
    writeFile(join(output, '.nojekyll'), ''),
    cp(join(project, 'scripts/static-catalog.js'), join(output, 'static-catalog.js')),
    cp(join(project, 'catalog.schema.json'), join(output, 'catalog.schema.json')),
    writeGeneratedCatalog(join(output, 'combined.yaml'), await encodeCatalogYaml(entities)),
    writeFile(join(output, 'index.html'), (await text(join(project, 'viewer/index.html')))
      .replace('  <title>Architecture Explorer</title>', '  <title>Cedar CRM | Architecture Explorer</title>\n  <meta name="default-manifest" content="combined.yaml">\n  <meta name="default-journeys" content="journeys.json">')
      .replace('<h1>Architecture Explorer</h1>', '<h1>Cedar CRM</h1>')),
  ]);
  const snapshotPath = join(output, 'snapshot.json');
  await writeFile(snapshotPath, JSON.stringify({ version: '0.1', scenarios, inputs: repositories.map((repository, index) => ({
    file: `catalogs/${repository}.yaml`, repository, workingTree: false, revision: cedarRevision, sha256: digest(sources[index]),
  })) }, null, 2));
  const snapshot = await loadSnapshot(snapshotPath);
  await writeFile(join(output, 'journeys.json'), JSON.stringify({ version: '0.1', catalogId: digest(await text(join(output, 'combined.yaml'))),
    scenarios: snapshot.scenarios.map(entry => ({ ...entry, steps: entry.steps.map(({ edge, ...rest }) => ({ ...rest, edgeId: edgeId(edge) })) })) }, null, 2));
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