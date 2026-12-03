import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'arch-package-'));
try {
  await execute('npm', ['run', 'build'], { cwd: project });
  const { stdout } = await execute('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', temporary], { cwd: project });
  const [packed] = JSON.parse(stdout);
  const paths = new Set(packed.files.map(file => file.path));
  for (const path of [
    'dist/bin.js', 'dist/index.js', 'dist/index.d.ts', 'catalog.schema.json', 'config.schema.json',
    'evidence.schema.json', 'examples/commerce/arch.evidence.json',
    '.agents/skills/architecture-catalog/SKILL.md', 'examples/commerce/storefront/arch.config.yaml', 'examples/sidecar/arch.config.yaml',
  ]) {
    assert.equal(paths.has(path), true, `Missing packed file: ${path}`);
  }
  assert.equal([...paths].some(path =>
    /^(src|node_modules|tests|scripts|\.demo|coverage|artifacts)\//.test(path) ||
    path.endsWith('.tgz') || /(^|\/)\.env(?:\.|$)/.test(path) ||
    /^examples\/.*\/(arch\.catalog\.yaml|architecture\.mmd)$/.test(path)), false);
  const readme = await readFile(join(project, 'README.md'), 'utf8');
  assert.match(readme, /^# Architecture Catalog Toolkit/);
  assert.doesNotMatch(readme, /Discussion log|implementation checkpoint/i);
  const consumer = join(temporary, 'consumer');
  await mkdir(join(consumer, 'src'), { recursive: true });
  await writeFile(join(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  await execute('npm', [
    'install', join(temporary, packed.filename), '--omit=dev', '--ignore-scripts',
    '--strict-ssl=false', '--registry=https://registry.npmjs.org', '--no-audit', '--no-fund',
  ], { cwd: consumer });
  const installed = JSON.parse(await readFile(join(consumer, 'node_modules', packed.name, 'package.json'), 'utf8'));
  assert.equal(installed.dependencies.typescript, '5.9.3');
  await writeFile(join(consumer, 'src/app.ts'), '// @arch component app website -- Isolated test application');
  await writeFile(join(consumer, 'arch.config.yaml'), [
    'version: "0.1"', 'namespace: isolated', 'application: component:isolated/app',
    'defaults:', '  system: system:isolated/product', '  owner: group:default/team',
    '  lifecycle: experimental', 'output: arch.catalog.yaml', 'include:', '  - src/**/*', '',
  ].join('\n'));
  const binary = join(consumer, 'node_modules/.bin/arch');
  const extracted = await execute(binary, ['extract', '--root', consumer], { cwd: consumer });
  assert.match(extracted.stdout, /^created:/);
  const checked = await execute(binary, ['check', '--root', consumer], { cwd: consumer });
  assert.match(checked.stdout, /^Current:/);
  const diff = await execute(binary, ['diff', 'arch.catalog.yaml', 'arch.catalog.yaml'], { cwd: consumer });
  assert.deepEqual(JSON.parse(diff.stdout).entities.changed, []);
  const merge = await execute(binary, ['merge', 'arch.catalog.yaml'], { cwd: consumer });
  assert.match(merge.stdout, /^# @arch generated catalog v0.1/);
  const api = await execute(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readFile } from 'node:fs/promises';
    import { analyzeDrift, parseCatalogYaml, mergeCatalogs, validateEvidence } from '${packed.name}';
    import schema from '${packed.name}/evidence.schema.json' with { type: 'json' };
    const entities = await parseCatalogYaml(await readFile('arch.catalog.yaml', 'utf8'));
    assert.equal((await mergeCatalogs([entities])).entities.length, 1);
    assert.equal(schema.$id, 'urn:arch:evidence:0.1');
    const evidence = JSON.parse(await readFile('node_modules/${packed.name}/examples/commerce/arch.evidence.json', 'utf8'));
    assert.equal(validateEvidence(evidence).observations.length, 3);
    const report = await analyzeDrift([entities], evidence);
    assert.deepEqual(report.findings.map(finding => finding.status), ['unresolved', 'unresolved', 'unresolved']);
    console.log('Installed library API: passed');
  `], { cwd: consumer });
  assert.match(api.stdout, /passed/);
  await writeFile(join(consumer, 'consumer.ts'), `
    import { extractCatalog, type RepoConfig } from '${packed.name}';
    const config: RepoConfig = {
      version: '0.1', namespace: 'consumer', application: 'component:consumer/app',
      defaults: { system: 'system:consumer/product', owner: 'group:default/team', lifecycle: 'experimental' },
      output: 'arch.catalog.yaml', include: ['src/**/*'],
    };
    const entities = await extractCatalog([], config);
    const count: number = entities.length;
    export { count };
  `);
  await execute(process.execPath, [
    join(consumer, 'node_modules/typescript/bin/tsc'), 'consumer.ts', '--noEmit', '--strict', '--skipLibCheck',
    '--module', 'nodenext', '--target', 'es2022',
  ], { cwd: consumer });
  const initRoot = join(consumer, 'initialized');
  await mkdir(initRoot);
  await execute(binary, ['init', '--root', initRoot, '--namespace', 'new', '--application', 'app', '--system', 'product', '--owner', 'team'], { cwd: consumer });
  assert.match(await readFile(join(initRoot, 'arch.config.yaml'), 'utf8'), /component:new\/app/);
  const exampleRoot = join(consumer, 'node_modules', packed.name, 'examples/commerce');
  const exampleCatalogs = [];
  for (const repository of ['storefront', 'cart', 'pricing']) {
    const root = join(exampleRoot, repository);
    await execute(binary, ['extract', '--root', root], { cwd: consumer });
    await execute(binary, ['check', '--root', root], { cwd: consumer });
    exampleCatalogs.push(join(root, 'arch.catalog.yaml'));
  }
  const diagram = await execute(binary, ['graph', ...exampleCatalogs], { cwd: consumer });
  assert.match(diagram.stdout, /^flowchart LR/);
  assert.match(diagram.stdout, /shares-state/);
  const drift = await execute(binary, ['drift', ...exampleCatalogs, '--evidence', join(exampleRoot, 'arch.evidence.json')], { cwd: consumer });
  assert.equal(drift.stderr, '');
  assert.deepEqual(JSON.parse(drift.stdout).findings.map(finding => finding.status), ['confirmed', 'undeclared', 'unresolved']);
  const sidecarRoot = join(consumer, 'node_modules', packed.name, 'examples/sidecar');
  await execute(binary, ['extract', '--root', sidecarRoot], { cwd: consumer });
  await execute(binary, ['check', '--root', sidecarRoot], { cwd: consumer });
  console.log('Isolated production tarball: init/extract/check/diff/drift/merge/graph, examples, library import and TypeScript consumer passed');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
