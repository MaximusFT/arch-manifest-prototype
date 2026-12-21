import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeCatalogs } from '../src/catalog.ts';
import { encodeCatalogYaml, writeGeneratedCatalog } from '../src/yaml.ts';

const namespace = 'load';
const owner = 'group:load/platform';
const system = 'system:load/load-system';
const ref = (kind, name) => `${kind}:${namespace}/${name}`;
const name = (prefix, index) => `${prefix}-${String(index).padStart(3, '0')}`;
export const defaultSeed = 20261221;

export async function generateLoad(seed = defaultSeed, path = 'load.yaml') {
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw new Error('Seed must be an unsigned nonzero 32-bit integer.');
  let state = seed;
  const next = bound => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % bound;
  const randomSet = (count, bound) => {
    const values = new Set();
    while (values.size < count) values.add(next(bound));
    return [...values].sort((left, right) => left - right);
  };
  const entities = [];
  const entity = (kind, name, type, spec = {}) => {
    const value = { apiVersion: 'backstage.io/v1alpha1', kind, metadata: { name, namespace, description: `Synthetic load fixture: ${name}` }, spec: {
      ...(kind === 'System' ? {} : { type, system }), ...(['Component', 'API'].includes(kind) ? { lifecycle: 'experimental' } : {}), owner,
      architecture: { version: '0.1', provenance: 'declared', source: { path, line: 1 } }, ...spec,
    } };
    entities.push(value);
    return value;
  };
  const interaction = (entry, type, target, native, extra = {}) => {
    (entry.spec.architecture.interactions ??= []).push({ type, target, provenance: 'declared', ...extra });
    if (native) (entry.spec[native] ??= []).push(target);
  };
  entity('System', 'load-system');
  const shell = entity('Component', 'load-shell', 'website');
  for (let index = 0; index < 300; index++) {
    const event = index >= 200;
    const id = event ? name('event', index - 200) : name('http', index);
    entity('API', id, event ? 'asyncapi' : 'openapi', { definition: event
      ? `asyncapi: 3.0.0\ninfo: {title: ${id}, version: '1.0'}\nchannels: {}\n`
      : `openapi: 3.0.3\ninfo: {title: ${id}, version: '1.0'}\npaths: {}\n` });
  }
  for (let index = 0; index < 50; index++) entity('Resource', name('resource', index), index < 20 ? 'state' : 'database');
  for (let index = 0; index < 100; index++) {
    const service = entity('Component', name('service', index), 'service', { providesApis: [ref('api', name('http', index * 2)), ref('api', name('http', index * 2 + 1))], dependsOn: [ref('component', name('service', (index + 1) % 100))] });
    interaction(service, 'publishes', ref('api', name('event', index)), 'providesApis');
    const destinations = [0, ...randomSet(15, 199).map(value => value + 1)];
    for (const target of destinations) interaction(service, 'calls', ref('api', name('http', target)), 'consumesApis');
    for (const target of randomSet(3, 100)) interaction(service, 'subscribes', ref('api', name('event', target)), 'consumesApis');
    interaction(service, 'writes', ref('resource', name('resource', 20 + index % 30)), 'dependsOn', { dataCategories: ['Synthetic record'] });
  }
  for (let index = 0; index < 20; index++) {
    const workspace = name('workspace', index);
    const page = name('page', index);
    const team = `group:load/client-${index % 4}`;
    entity('Component', workspace, 'microfrontend', { owner: team, subcomponentOf: ref('component', 'load-shell') });
    interaction(shell, 'hosts', ref('component', workspace));
    entity('Component', page, 'page', { owner: team, subcomponentOf: ref('component', workspace) });
    let parent = page;
    for (let offset = 0; offset < (index === 0 ? 18 : 3); offset++) {
      const module = `${workspace}-block-${String(offset).padStart(2, '0')}`;
      const entry = entity('Component', module, 'module', { owner: team, subcomponentOf: ref('component', index === 0 ? parent : page) });
      interaction(entry, 'calls', ref('api', 'http-000'), 'consumesApis', { operations: [{ name: 'Lookup', response: { type: 'SyntheticResult', usedFields: ['id'] } }] });
      interaction(entry, offset === 0 ? 'writes' : 'reads', ref('resource', name('resource', index)), 'dependsOn', { dataCategories: ['Synthetic id'] });
      parent = module;
    }
  }
  const first = await encodeCatalogYaml(entities);
  const lines = new Map(first.split('\n').flatMap((line, index) => line.startsWith('  name: ') ? [[line.slice(8), index + 1]] : []));
  for (const entry of entities) {
    const line = lines.get(entry.metadata.name);
    if (!line) throw new Error(`Missing generated source anchor: ${entry.metadata.name}`);
    entry.spec.architecture.source.line = line;
  }
  const { edges, unresolved } = await mergeCatalogs([entities]);
  const yaml = await encodeCatalogYaml(entities);
  return { yaml, stats: { seed, services: 100, microfrontends: 20, resources: 50, apis: 300, eventContracts: 100,
    entities: entities.length, edges: edges.length, unresolved: unresolved.length, bytes: Buffer.byteLength(yaml), sha256: createHash('sha256').update(yaml).digest('hex') } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [output, seed = String(defaultSeed)] = process.argv.slice(2);
  if (!output) throw new Error('Usage: node scripts/generate-explorer-load.mjs <new-output.yaml> [seed]');
  const { yaml, stats } = await generateLoad(Number(seed), basename(output));
  await writeGeneratedCatalog(resolve(output), yaml);
  console.log(JSON.stringify(stats, null, 2));
}