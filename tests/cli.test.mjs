import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { stringify } from 'yaml';
import { runCli } from '../src/cli.ts';
import { encodeCatalogYaml, parseCatalogYaml, parseConfigYaml } from '../src/yaml.ts';
import { catalogToMermaid } from '../src/graph.ts';
import { createLinkFixture } from './fixtures/links.mjs';

const config = {
  version: '0.1', namespace: 'storefront', application: 'component:storefront/basket',
  defaults: { system: 'system:commerce/platform', owner: 'group:default/cart-team', lifecycle: 'production' },
  output: 'arch.catalog.yaml', include: ['src/**/*'],
};
const source = '// @arch component basket module -- Persistent basket\n// @arch calls api:cart/cart-api';
const commerce = JSON.parse(await readFile(new URL('./fixtures/commerce.json', import.meta.url), 'utf8'));

async function repository(context) {
  const root = await mkdtemp(join(tmpdir(), 'arch-cli-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src/basket.ts'), source);
  await writeFile(join(root, 'arch.config.yaml'), stringify(config));
  return root;
}

async function invoke(args) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(args, { stdout: text => { stdout += text; }, stderr: text => { stderr += text; } });
  return { code, stdout, stderr };
}

test('CLI help does not read repository files', async () => {
  const result = await invoke(['--help', '--root', '/missing-directory']);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /extract.*--root/);
});

test('extract writes YAML and check is current without changing file time', async context => {
  const root = await repository(context);
  assert.equal((await invoke(['extract', '--root', root])).code, 0);
  const path = join(root, config.output);
  const catalog = await parseCatalogYaml(await readFile(path, 'utf8'));
  assert.equal(catalog[0].metadata.name, 'basket');
  assert.deepEqual(catalog[0].spec.consumesApis, ['api:cart/cart-api']);
  const before = await stat(path);
  const result = await invoke(['check', '--root', root]);
  assert.equal(result.code, 0);
  assert.equal((await stat(path)).mtimeMs, before.mtimeMs);
});

test('check returns 1 on a missing catalog and does not create it', async context => {
  const root = await repository(context);
  const result = await invoke(['check', '--root', root]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Missing generated catalog/);
  await assert.rejects(readFile(join(root, config.output)), { code: 'ENOENT' });
});

test('extract embeds a local API definition and check detects changes to it', async context => {
  const root = await repository(context);
  const contract = 'type Query { basket: String }\n';
  await writeFile(join(root, 'src/basket.graphql'), contract);
  await writeFile(join(root, 'arch.config.yaml'), stringify({ ...config, entities: [{
    apiVersion: 'backstage.io/v1alpha1', kind: 'API', metadata: { name: 'basket-api', description: 'Basket contract' },
    spec: { owner: 'group:default/cart-team', lifecycle: 'production', type: 'graphql', definitionFile: 'src/basket.graphql' },
  }] }));
  const result = await invoke(['extract', '--root', root]);
  assert.equal(result.code, 0, result.stderr);
  const catalog = await parseCatalogYaml(await readFile(join(root, config.output), 'utf8'));
  const api = catalog.find(entity => entity.kind === 'API');
  assert.equal(api.spec.definition, contract);
  assert.equal(api.spec.definitionFile, undefined);
  assert.equal((await invoke(['check', '--root', root])).code, 0);
  await writeFile(join(root, 'src/basket.graphql'), 'type Query { basket: Int }\n');
  assert.equal((await invoke(['check', '--root', root])).code, 1);
});

test('extract rejects a definitionFile that escapes the repository', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'arch.config.yaml'), stringify({ ...config, entities: [{
    apiVersion: 'backstage.io/v1alpha1', kind: 'API', metadata: { name: 'basket-api', description: 'Basket contract' },
    spec: { owner: 'group:default/cart-team', lifecycle: 'production', type: 'graphql', definitionFile: '../basket.graphql' },
  }] }));
  const result = await invoke(['extract', '--root', root]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /repository-relative contract file/);
  await assert.rejects(readFile(join(root, config.output), 'utf8'), { code: 'ENOENT' });
});

test('check returns 1 for stale source but never rewrites output', async context => {
  const root = await repository(context);
  await invoke(['extract', '--root', root]);
  const path = join(root, config.output);
  const before = await readFile(path, 'utf8');
  await writeFile(join(root, 'src/basket.ts'), source.replace('Persistent basket', 'Persistent basket with coupons'));
  const result = await invoke(['check', '--root', root]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Stale generated catalog/);
  assert.equal(await readFile(path, 'utf8'), before);
});

test('repeated extract reports unchanged and stale output can be regenerated', async context => {
  const root = await repository(context);
  await invoke(['extract', '--root', root]);
  assert.match((await invoke(['extract', '--root', root])).stdout, /^unchanged:/);
  await writeFile(join(root, 'src/basket.ts'), source.replace('Persistent basket', 'Updated basket'));
  assert.match((await invoke(['extract', '--root', root])).stdout, /^updated:/);
  assert.equal((await invoke(['check', '--root', root])).code, 0);
});

test('custom config records its actual source path on inline entities', async context => {
  const root = await repository(context);
  await mkdir(join(root, 'config'));
  const sentry = {
    apiVersion: 'backstage.io/v1alpha1', kind: 'Resource',
    metadata: { name: 'sentry', namespace: 'external', description: 'Error reporting' },
    spec: { type: 'external-service', owner: 'group:default/platform-team' },
  };
  await writeFile(join(root, 'config/architecture.yaml'), stringify({ ...config, entities: [sentry] }));
  const result = await invoke(['extract', '--root', root, '--config', 'config/architecture.yaml']);
  assert.equal(result.code, 0);
  const catalog = await parseCatalogYaml(await readFile(join(root, config.output), 'utf8'));
  assert.equal(catalog.find(entity => entity.metadata.name === 'sentry').spec.architecture.source.path, 'config/architecture.yaml');
});

test('CLI refuses config symlinks and does not create output', async context => {
  const root = await repository(context);
  const target = join(root, 'src', 'settings.yaml');
  await writeFile(target, stringify(config));
  await createLinkFixture(target, join(root, 'alias.yaml'));
  const result = await invoke(['extract', '--root', root, '--config', 'alias.yaml']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /symlink/);
  await assert.rejects(readFile(join(root, config.output)), { code: 'ENOENT' });
});

test('extract preserves a hand-written output file', async context => {
  const root = await repository(context);
  const path = join(root, config.output);
  await writeFile(path, 'manual: true\n');
  const result = await invoke(['extract', '--root', root]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /hand-written/);
  assert.equal(await readFile(path, 'utf8'), 'manual: true\n');
});

test('diff reads real YAML inputs and reports a changed business entity', async context => {
  const root = await repository(context);
  const before = commerce.repositories.flatMap(repository => repository.entities);
  const after = structuredClone(before);
  after[1].metadata.description = 'Updated application shell';
  await writeFile(join(root, 'before.yaml'), await encodeCatalogYaml(before));
  await writeFile(join(root, 'after.yaml'), await encodeCatalogYaml(after));
  const result = await invoke(['diff', 'before.yaml', 'after.yaml', '--root', root]);
  assert.equal(result.code, 0);
  assert.equal(JSON.parse(result.stdout).entities.changed[0].kind, 'content');
});

test('drift resolves paths from --root and writes a JSON report for undeclared calls', async context => {
  const root = await repository(context);
  assert.equal((await invoke(['extract', '--root', root])).code, 0);
  const catalogPath = join(root, config.output);
  const catalogBefore = await readFile(catalogPath, 'utf8');
  const pricing = commerce.repositories.find(repository => repository.name === 'pricing-service');
  await writeFile(join(root, 'pricing.yaml'), await encodeCatalogYaml(pricing.entities));
  const fixture = JSON.parse(await readFile(new URL('../examples/commerce/arch.evidence.json', import.meta.url), 'utf8'));
  const evidence = JSON.stringify({
    ...fixture,
    coveredCallers: ['component:storefront/basket'],
    observations: [{
      id: 'basket-pricing', type: 'calls', source: 'component:storefront/basket', target: 'api:pricing/pricing-api',
    }],
  });
  const evidencePath = join(root, 'evidence.json');
  await writeFile(evidencePath, evidence);
  const result = await invoke(['drift', config.output, 'pricing.yaml', '--evidence', 'evidence.json', '--root', root]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.equal(report.provenance.runId, fixture.provenance.runId);
  assert.deepEqual(report.findings.map(finding => finding.status), ['undeclared']);
  assert.equal(await readFile(catalogPath, 'utf8'), catalogBefore);
  assert.equal(await readFile(evidencePath, 'utf8'), evidence);
});

test('drift returns code 2 with no report for invalid evidence files', async context => {
  const root = await repository(context);
  assert.equal((await invoke(['extract', '--root', root])).code, 0);
  await writeFile(join(root, 'malformed.json'), '{');
  await writeFile(join(root, 'wrong-shape.json'), '[]');
  await writeFile(join(root, 'too-large.json'), '');
  await truncate(join(root, 'too-large.json'), 16 * 1024 * 1024 + 1);
  for (const [file, message] of [
    ['malformed.json', /Invalid evidence JSON/],
    ['wrong-shape.json', /Invalid runtime evidence/],
    ['too-large.json', /JSON exceeds 16 MiB/],
    ['src', /JSON input must be a regular file/],
  ]) {
    const result = await invoke(['drift', config.output, '--evidence', file, '--root', root]);
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
});

test('merge consumes three YAML catalogs and produces a complete stream on stdout', async context => {
  const root = await repository(context);
  const files = [];
  for (const [index, repository] of commerce.repositories.entries()) {
    const name = `repo-${index}.yaml`;
    await writeFile(join(root, name), await encodeCatalogYaml(repository.entities));
    files.push(name);
  }
  const result = await invoke(['merge', ...files, '--root', root]);
  assert.equal(result.code, 0);
  assert.equal((await parseCatalogYaml(result.stdout)).length, 16);
  assert.equal(result.stderr, '');
});

test('merge reports incomplete access without inventing missing nodes', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'frontend.yaml'), await encodeCatalogYaml(commerce.repositories[0].entities));
  const result = await invoke(['merge', 'frontend.yaml', '--root', root]);
  assert.equal(result.code, 0);
  assert.match(result.stderr, /api:cart\/cart-api/);
  assert.equal((await parseCatalogYaml(result.stdout)).length, 11);
});

test('merge can atomically write a separate output but cannot replace an input', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'frontend.yaml'), await encodeCatalogYaml(commerce.repositories[0].entities));
  assert.equal((await invoke(['merge', 'frontend.yaml', '--root', root, '--output', 'combined.yaml'])).code, 0);
  assert.equal((await parseCatalogYaml(await readFile(join(root, 'combined.yaml'), 'utf8'))).length, 11);
  const refused = await invoke(['merge', 'frontend.yaml', '--root', root, '--output', 'frontend.yaml']);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /cannot replace an input/);
});

for (const [args, pattern] of [
  [['unknown'], /Unknown command/],
  [['diff'], /exactly two/],
  [['drift', 'catalog.yaml'], /requires at least one catalog file and --evidence/],
  [['drift', '--evidence', 'evidence.json'], /requires at least one catalog file and --evidence/],
  [['diff', '--evidence', 'evidence.json'], /only valid for drift/],
  [['merge'], /at least one/],
  [['extract', '--output', 'override.yaml'], /only valid for merge/],
  [['merge', '--config', 'override.yaml'], /only valid for extract\/check/],
  [['extract', '--config', '../outside.yaml'], /inside the repository/],
  [['extract', '--bogus'], /Unknown option/],
]) {
  test(`invalid CLI arguments (${args.join(' ')}) return code 2`, async context => {
    const root = await repository(context);
    const result = await invoke([...args, '--root', root]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, pattern);
  });
}

test('Node executable entry point exits with the check result', async context => {
  const root = await repository(context);
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const execute = promisify(execFile);
  await assert.rejects(execute(process.execPath, [cli, 'check', '--root', root]), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Missing generated catalog/);
    return true;
  });
  const result = await execute(process.execPath, [cli, 'extract', '--root', root]);
  assert.match(result.stdout, /^created:/);
});

test('merge refuses duplicate entity ownership and writes no output', async context => {
  const root = await repository(context);
  const text = await encodeCatalogYaml(commerce.repositories[0].entities);
  await writeFile(join(root, 'first.yaml'), text);
  await writeFile(join(root, 'second.yaml'), text);
  const result = await invoke(['merge', 'first.yaml', 'second.yaml', '--root', root, '--output', 'combined.yaml']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Duplicate entity across catalogs/);
  await assert.rejects(readFile(join(root, 'combined.yaml')), { code: 'ENOENT' });
});

test('output symlink makes check fail without altering the target', async context => {
  const root = await repository(context);
  const target = join(root, 'src', 'manual.yaml');
  await writeFile(target, 'manual: true\n');
  await createLinkFixture(target, join(root, config.output));
  const result = await invoke(['check', '--root', root]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /symlink/);
  assert.equal(await readFile(target, 'utf8'), 'manual: true\n');
});

test('three repositories can extract annotated sources, check freshness and merge into one complete YAML catalog', async context => {
  const parent = await mkdtemp(join(tmpdir(), 'arch-cli-system-'));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const files = [];
  const verbs = new Map([
    ['depends-on', 'dependsOn'], ['calls', 'calls'], ['publishes', 'publishes'],
    ['subscribes', 'subscribes'], ['reads', 'reads'], ['writes', 'writes'],
    ['shares-state', 'sharesState'], ['hosts', 'hosts'], ['uses', 'uses'],
  ]);
  for (const repository of commerce.repositories) {
    const root = join(parent, repository.name);
    await mkdir(join(root, 'src'), { recursive: true });
    const components = repository.entities.filter(entity => entity.kind === 'Component');
    const first = components[0];
    const settings = {
      ...config, namespace: first.metadata.namespace,
      application: `component:${first.metadata.namespace}/${first.metadata.name}`,
      defaults: { system: first.spec.system, owner: first.spec.owner, lifecycle: first.spec.lifecycle },
      entities: repository.entities.filter(entity => entity.kind !== 'Component'),
    };
    const blocks = [];
    for (const component of components) {
      const tags = [
        `component ${component.metadata.name} ${component.spec.type} -- ${component.metadata.description}`,
        `owner ${component.spec.owner}`, `system ${component.spec.system}`,
      ];
      if (component.spec.subcomponentOf) tags.push(`partOf ${component.spec.subcomponentOf}`);
      const interactions = component.spec.architecture.interactions ?? [];
      for (const [field, verb] of [['dependsOn', 'dependsOn'], ['consumesApis', 'calls'], ['providesApis', 'provides']]) {
        for (const target of component.spec[field] ?? []) {
          if (!interactions.some(interaction => interaction.target === target)) tags.push(`${verb} ${target}`);
        }
      }
      for (const interaction of interactions) {
        tags.push(`${verbs.get(interaction.type)} ${interaction.target}${interaction.description ? ` -- ${interaction.description}` : ''}`);
      }
      blocks.push(`/**\n${tags.map(tag => ` * @arch ${tag}`).join('\n')}\n */\nexport const ${component.metadata.name.replaceAll('-', '_')} = {};`);
    }
    await writeFile(join(root, 'src/architecture.ts'), blocks.join('\n\n'));
    await writeFile(join(root, 'arch.config.yaml'), stringify(settings));
    const extracted = await invoke(['extract', '--root', root]);
    assert.equal(extracted.code, 0, extracted.stderr);
    const checked = await invoke(['check', '--root', root]);
    assert.equal(checked.code, 0, checked.stderr);
    files.push(join(root, config.output));
  }
  const result = await invoke(['merge', ...files, '--root', parent]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  const merged = await parseCatalogYaml(result.stdout);
  assert.equal(merged.length, 16);
  assert.equal(merged.find(entity => entity.metadata.name === 'basket-adapter').spec.architecture.interactions[0].type, 'shares-state');
  assert.equal(merged.filter(entity => entity.kind === 'API').length, 2);
});

test('init creates validated config without modifying sources or guessing a component', async context => {
  const root = await mkdtemp(join(tmpdir(), 'arch-init-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const result = await invoke(['init', '--root', root, '--namespace', 'storefront', '--application', 'app-shell', '--system', 'system:commerce/product', '--owner', 'group:default/platform-team']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(await readFile(join(root, 'arch.config.yaml'), 'utf8'), /component:storefront\/app-shell/);
  await assert.rejects(readFile(join(root, 'src/app.ts')), { code: 'ENOENT' });
  assert.match(result.stdout, /<type> -- <description>/);
});

test('init never overwrites an existing config', async context => {
  const root = await repository(context);
  const before = await readFile(join(root, 'arch.config.yaml'), 'utf8');
  const result = await invoke(['init', '--root', root, '--namespace', 'storefront', '--application', 'basket', '--system', 'platform', '--owner', 'team']);
  assert.equal(result.code, 2);
  assert.equal(await readFile(join(root, 'arch.config.yaml'), 'utf8'), before);
});

test('init requires explicit ownership and system inputs', async context => {
  const root = await repository(context);
  const result = await invoke(['init', '--root', root, '--namespace', 'storefront']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /requires --namespace/);
});

test('graph emits typed Mermaid relations from a real YAML catalog', async context => {
  const root = await repository(context);
  const catalog = commerce.repositories.flatMap(repository => repository.entities);
  await writeFile(join(root, 'combined.yaml'), await encodeCatalogYaml(catalog));
  const result = await invoke(['graph', 'combined.yaml', '--root', root]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^flowchart LR/);
  assert.match(result.stdout, /shares-state/);
  assert.match(result.stdout, /hosts/);
  assert.equal(result.stdout.includes('undefined'), false);
});

test('graph links a component to its system without repeating membership for its children', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'arch.config.yaml'), stringify({ ...config, entities: [{
    apiVersion: 'backstage.io/v1alpha1', kind: 'System',
    metadata: { name: 'platform', namespace: 'commerce', description: 'Commerce platform' },
    spec: { owner: 'group:default/cart-team' },
  }] }));
  await writeFile(join(root, 'src/adapter.ts'), '// @arch component adapter module -- Basket adapter\n// @arch partOf basket');
  const extracted = await invoke(['extract', '--root', root]);
  assert.equal(extracted.code, 0, extracted.stderr);
  const result = await invoke(['graph', config.output, '--root', root]);
  assert.equal(result.code, 0, result.stderr);
  const basket = result.stdout.match(/(node\d+)\["basket \(module\)"\]/)?.[1];
  const platform = result.stdout.match(/(node\d+)\["platform \(system\)"\]/)?.[1];
  assert.ok(basket && platform);
  assert.deepEqual(result.stdout.split('\n').filter(line => line.includes('in-system')), [
    `  ${basket} -.->|"in-system"| ${platform}`,
  ]);
});

test('graph preserves unresolved targets visibly', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'frontend.yaml'), await encodeCatalogYaml(commerce.repositories[0].entities));
  const result = await invoke(['graph', 'frontend.yaml', '--root', root]);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /api:cart\/cart-api \(unresolved\)/);
  assert.match(result.stdout, /classDef unresolved/);
});

test('configuration-only extraction works without a source-language adapter', async context => {
  const root = await repository(context);
  await rm(join(root, 'src/basket.ts'));
  await writeFile(join(root, 'src/Service.java'), 'class Service {}');
  const settings = await parseConfigYaml(await readFile(new URL('../examples/sidecar/arch.config.yaml', import.meta.url), 'utf8'));
  await writeFile(join(root, 'arch.config.yaml'), stringify(settings));
  const extracted = await invoke(['extract', '--root', root]);
  assert.equal(extracted.code, 0, extracted.stderr);
  assert.equal((await parseCatalogYaml(await readFile(join(root, settings.output), 'utf8'))).length, 2);
  assert.equal((await invoke(['check', '--root', root])).code, 0);
});

test('graph escapes Mermaid syntax in custom type labels', async () => {
  const input = structuredClone(commerce.repositories.flatMap(repository => repository.entities));
  input.find(entity => entity.kind === 'Component').spec.type = '"] --> malicious["';
  const output = await catalogToMermaid([input]);
  assert.equal(output.includes('"] --> malicious["'), false);
  assert.match(output, /&#34;/);
});

test('graph output is independent of catalog input order', async () => {
  const input = commerce.repositories.map(repository => repository.entities);
  assert.equal(await catalogToMermaid(input), await catalogToMermaid([...input].reverse()));
});

test('explore keeps grandchildren out of the first drill-down and links back to parents', async context => {
  const root = await repository(context);
  await writeFile(join(root, 'src/basket.ts'), `${source} -- Read the stored basket when needed`);
  await writeFile(join(root, 'src/adapter.ts'), '// @arch component adapter module -- Basket adapter\n// @arch partOf basket');
  await writeFile(join(root, 'src/cache.ts'), '// @arch component cache module -- Snapshot cache\n// @arch partOf adapter');
  const result = await invoke(['extract', '--root', root]);
  assert.equal(result.code, 0, result.stderr);
  const explored = await invoke(['explore', config.output, '--root', root]);
  assert.equal(explored.code, 0, explored.stderr);
  const [overview, adapter, basket, cache] = explored.stdout.split(/^## Component \d+$/mu);
  assert.match(overview, /\[component:storefront\/basket\]\(#component-2\)/);
  assert.doesNotMatch(overview, /adapter|cache/);
  assert.match(basket, /\[component:storefront\/adapter\]\(#component-1\)/);
  assert.doesNotMatch(basket, /cache/);
  assert.match(adapter, /\[component:storefront\/cache\]\(#component-3\)/);
  assert.match(cache, /Parent: \[component:storefront\/adapter\]\(#component-1\)/);
  assert.match(basket, /api:cart\/cart-api \(unresolved\)/);
  assert.match(basket, /api:cart\/cart-api \(unresolved\): Read the stored basket when needed/);
});

test('explore summarizes resolved contracts without describing root components as direct callers', async context => {
  const root = await repository(context);
  const catalog = commerce.repositories.flatMap(repository => repository.entities);
  await writeFile(join(root, 'combined.yaml'), await encodeCatalogYaml(catalog));
  const explored = await invoke(['explore', 'combined.yaml', '--root', root]);
  assert.equal(explored.code, 0, explored.stderr);
  const [overview] = explored.stdout.split(/^## Component \d+$/mu);
  assert.match(overview, /via api:cart\/cart-api/);
  assert.match(overview, /not direct calls/);
  assert.doesNotMatch(overview, /\|"calls"\|/);
  assert.match(explored.stdout, /providers: \[component:cart\/cart-service\]\(#component-\d+\)/);
});
