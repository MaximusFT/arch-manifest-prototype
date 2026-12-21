import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const npmCli = process.env.npm_execpath;
function runNpm(args, cwd) {
  return npmCli ? execute(process.execPath, [npmCli, ...args], { cwd }) : execute('npm', args, { cwd });
}

const project = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(await realpath(tmpdir()), 'arch-package-'));
try {
  await runNpm(['run', 'build'], project);
  const { stdout } = await runNpm(['pack', '--json', '--ignore-scripts', '--pack-destination', temporary], project);
  const [packed] = JSON.parse(stdout);
  const paths = new Set(packed.files.map(file => file.path));
  for (const path of [
    'dist/bin.js', 'dist/index.js', 'dist/index.d.ts', 'catalog.schema.json', 'config.schema.json',
    'dist/compare.js', 'dist/projection.js', 'dist/runtime.js', 'dist/browser-assets.js',
    'viewer/frontend.js', 'viewer/research.js', 'viewer/impact.js', 'viewer/analysis-panel.js', 'viewer/static-catalog.js',
    'evidence.schema.json', 'examples/commerce/arch.evidence.json',
    '.agents/skills/architecture-catalog/SKILL.md', 'examples/commerce/storefront/arch.config.yaml', 'examples/sidecar/arch.config.yaml',
    'scope.schema.json', 'docs/manifest/SCOPE.example.json', 'docs/manifest/MAINTENANCE.md', 'examples/rollout/rehearse.mjs',
    'dist/audit.js', 'dist/maintenance.js', 'dist/integration.js', 'dist/rollout.js',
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
  await runNpm([
    'install', join(temporary, packed.filename), '--omit=dev', '--ignore-scripts',
    '--strict-ssl=false', '--registry=https://registry.npmjs.org', '--no-audit', '--no-fund',
  ], consumer);
  const installedRoot = join(consumer, 'node_modules', packed.name);
  const installed = JSON.parse(await readFile(join(installedRoot, 'package.json'), 'utf8'));
  assert.equal(installed.dependencies.typescript, '5.9.3');
  await writeFile(join(consumer, 'src/app.ts'), '// @arch component app website -- Isolated test application');
  await writeFile(join(consumer, 'arch.config.yaml'), [
    'version: "0.1"', 'namespace: isolated', 'application: component:isolated/app',
    'defaults:', '  system: system:isolated/product', '  owner: group:default/team',
    '  lifecycle: experimental', 'output: arch.catalog.yaml', 'include:', '  - src/**/*', '',
  ].join('\n'));
  const binary = join(consumer, 'node_modules/.bin/arch');
  const windows = process.platform === 'win32';
  if (windows) await access(`${binary}.cmd`);
  const runArch = args => windows
    ? execute(process.execPath, [join(installedRoot, installed.bin.arch), ...args], { cwd: consumer })
    : execute(binary, args, { cwd: consumer });
  const extracted = await runArch(['extract', '--root', consumer]);
  assert.match(extracted.stdout, /^created:/);
  const checked = await runArch(['check', '--root', consumer]);
  assert.match(checked.stdout, /^Current:/);
  const diff = await runArch(['diff', 'arch.catalog.yaml', 'arch.catalog.yaml']);
  assert.deepEqual(JSON.parse(diff.stdout).entities.changed, []);
  const merge = await runArch(['merge', 'arch.catalog.yaml']);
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
  await runArch(['init', '--root', initRoot, '--namespace', 'new', '--application', 'app', '--system', 'product', '--owner', 'team']);
  assert.match(await readFile(join(initRoot, 'arch.config.yaml'), 'utf8'), /component:new\/app/);
  const exampleRoot = join(installedRoot, 'examples/commerce');
  const exampleCatalogs = [];
  for (const repository of ['storefront', 'cart', 'pricing']) {
    const root = join(exampleRoot, repository);
    await runArch(['extract', '--root', root]);
    await runArch(['check', '--root', root]);
    exampleCatalogs.push(join(root, 'arch.catalog.yaml'));
  }
  const diagram = await runArch(['graph', ...exampleCatalogs]);
  assert.match(diagram.stdout, /^flowchart LR/);
  assert.match(diagram.stdout, /shares-state/);
  const drift = await runArch(['drift', ...exampleCatalogs, '--evidence', join(exampleRoot, 'arch.evidence.json')]);
  assert.equal(drift.stderr, '');
  assert.deepEqual(JSON.parse(drift.stdout).findings.map(finding => finding.status), ['confirmed', 'undeclared', 'unresolved']);
  const sidecarRoot = join(installedRoot, 'examples/sidecar');
  await runArch(['extract', '--root', sidecarRoot]);
  await runArch(['check', '--root', sidecarRoot]);
  const inventory = await runArch(['inventory', '--scope', join(installedRoot, 'docs/manifest/SCOPE.example.json')]);
  assert.equal(JSON.parse(inventory.stdout).coverage.repositories, 0);
  const originalRules = '# User rules with no final newline';
  await writeFile(join(consumer, 'AGENTS.md'), originalRules);
  assert.equal(JSON.parse((await runArch(['integration', 'preview'])).stdout).files.length, 4);
  assert.equal(await readFile(join(consumer, 'AGENTS.md'), 'utf8'), originalRules);
  assert.equal(JSON.parse((await runArch(['integration', 'install'])).stdout).files.length, 4);
  assert.equal(JSON.parse((await runArch(['integration', 'install'])).stdout).files.length, 0);
  assert.match(await readFile(join(consumer, '.agents/skills/architecture-catalog/SKILL.md'), 'utf8'), /^---\nname: architecture-catalog/);
  await runArch(['integration', 'remove']);
  assert.equal(await readFile(join(consumer, 'AGENTS.md'), 'utf8'), originalRules);
  if (process.env.ARCH_REHEARSE_INSTALLED === '1') {
    const rehearsal = await execute(process.execPath, [join(installedRoot, 'examples/rollout/rehearse.mjs')], { cwd: consumer });
    assert.equal(JSON.parse(rehearsal.stdout).inputs, 34);
    console.log(rehearsal.stdout.trim());
  }
  console.log('Isolated production tarball: init/extract/check/diff/drift/merge/graph, examples, library import and TypeScript consumer passed');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
