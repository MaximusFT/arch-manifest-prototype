import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { rollout } from '../src/rollout.ts';
import { git } from '../src/audit.ts';

test('M-04 nested checkout is discovered separately and an unopened gitlink blocks latest', async context => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'arch-boundaries-'));
  context.after(() => rm(root, { force: true, recursive: true }));
  const work = join(root, 'work');
  const parent = join(work, 'parent');
  const nested = join(parent, 'nested');
  const artifacts = join(root, 'artifacts');
  await mkdir(artifacts, { mode: 0o700 });
  for (const [directory, namespace] of [[parent, 'parent'], [nested, 'nested']]) {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'arch.config.yaml'), JSON.stringify({ version: '0.1', namespace, application: `component:${namespace}/app`, defaults: { system: 'system:example/platform', owner: `group:${namespace}/team`, lifecycle: 'production' }, include: ['**/*.ts'], output: 'arch.catalog.yaml' }));
    await writeFile(join(directory, 'app.ts'), '// @arch component app service -- Own component\n');
    await git(directory, ['init', '-q']);
    await git(directory, ['add', '--', 'app.ts', 'arch.config.yaml']);
    await git(directory, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Fixture']);
  }
  const scope = join(root, 'scope.json');
  const settings = { version: '1', roots: ['work', 'work/parent'], repositories: [], exclude: [], mode: 'plan', artifactDirectory: 'artifacts' };
  await writeFile(scope, JSON.stringify(settings));
  const full = await rollout(scope, { aggregate: true });
  assert.equal(full.status, 'complete');
  assert.equal(full.included, 2);
  const manifest = JSON.parse(await readFile(join(full.run, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.inputs.map(entry => entry.applicationId).sort(), ['component:nested/app', 'component:parent/app']);
  assert.ok(manifest.inputs.every(entry => entry.entities === 1));
  await writeFile(scope, JSON.stringify({ ...settings, roots: ['work/parent', 'work', 'work'] }));
  await assert.rejects(rollout(scope, { aggregate: true }), /Invalid rollout scope/);
  await writeFile(scope, JSON.stringify({ ...settings, roots: ['work/parent', 'work'] }));
  const resumed = await rollout(scope, { aggregate: true, resume: basename(full.run) });
  assert.equal(resumed.reused, 2);
  assert.equal(await readFile(join(resumed.run, 'combined.yaml'), 'utf8'), await readFile(join(full.run, 'combined.yaml'), 'utf8'));
  await assert.rejects(rollout(scope, { aggregate: true, application: 'component:nested/app', resume: basename(full.run) }), /Checkpoint scope or version differs/);
  const latest = await readFile(join(artifacts, 'latest.json'), 'utf8');
  const revision = (await git(nested, ['rev-parse', 'HEAD'])).trim();
  await git(parent, ['update-index', '--add', '--cacheinfo', `160000,${revision},uninitialized`]);
  const refused = await rollout(scope, { aggregate: true });
  assert.equal(refused.status, 'failed');
  assert.match(refused.repositories.find(repo => repo.reason?.includes('gitlinks')).reason, /uninitialized/);
  assert.equal(await readFile(join(artifacts, 'latest.json'), 'utf8'), latest);
  await writeFile(scope, JSON.stringify({ ...settings, exclude: ['parent/uninitialized', 'uninitialized'] }));
  assert.equal((await rollout(scope, { aggregate: true })).status, 'complete');
});

test('F9 reports an unpacked project and refuses to resume after a monorepo input disappears', async context => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'arch-incomplete-'));
  context.after(() => rm(root, { force: true, recursive: true }));
  const checkout = join(root, 'work', 'mono');
  const archived = join(root, 'work', 'unpacked');
  const artifacts = join(root, 'artifacts');
  await mkdir(artifacts, { mode: 0o700 });
  for (const [directory, namespace] of [[join(checkout, 'ui'), 'ui'], [join(checkout, 'worker'), 'worker'], [archived, 'unpacked']]) {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'arch.config.yaml'), JSON.stringify({ version: '0.1', namespace, application: `component:${namespace}/app`, defaults: { system: 'system:example/platform', owner: `group:${namespace}/team`, lifecycle: 'production' }, include: ['**/*.ts'], output: 'arch.catalog.yaml' }));
    await writeFile(join(directory, 'app.ts'), '// @arch component app service -- Own component\n');
  }
  await git(checkout, ['init', '-q']);
  await git(checkout, ['add', '.']);
  await git(checkout, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Fixture']);
  const scope = join(root, 'scope.json');
  const settings = { version: '1', roots: ['work'], repositories: [{ id: 'my-monorepo', path: 'work/mono' }], exclude: [], mode: 'plan', artifactDirectory: 'artifacts' };
  await writeFile(scope, JSON.stringify(settings));
  const refused = await rollout(scope, { aggregate: true });
  assert.equal(refused.status, 'failed');
  const candidate = refused.repositories.find(repo => repo.path === archived);
  assert.equal(candidate.status, 'inaccessible');
  assert.equal(candidate.revision, undefined);
  assert.match(candidate.reason, /no verified Git revision/i);
  assert.equal(refused.repositories.find(repo => repo.repositoryId === 'my-monorepo').apps.length, 2);
  await assert.rejects(readFile(join(artifacts, 'latest.json')), { code: 'ENOENT' });
  await writeFile(scope, JSON.stringify({ ...settings, exclude: ['unpacked'] }));
  const full = await rollout(scope, { aggregate: true });
  assert.equal(full.status, 'complete');
  assert.equal(full.included, 2);
  assert.ok(full.excludedPaths.includes('unpacked'));
  const latest = await readFile(join(artifacts, 'latest.json'), 'utf8');
  await rm(join(checkout, 'worker', 'arch.config.yaml'));
  const resume = await rollout(scope, { aggregate: true, resume: basename(full.run) });
  assert.equal(resume.status, 'failed');
  assert.match(await readFile(join(resume.run, 'journal.json'), 'utf8'), /worker\/arch.config.yaml/);
  assert.equal(await readFile(join(artifacts, 'latest.json'), 'utf8'), latest);
  await rm(join(full.run, 'batch-1.json'));
  await assert.rejects(rollout(scope, { aggregate: true, resume: basename(full.run) }), /checkpoint.*batch-1\.json/i);
  assert.equal(await readFile(join(artifacts, 'latest.json'), 'utf8'), latest);
});

test('S4c authenticates the completeness of each batch receipt and refuses an interrupted index write', async context => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'arch-checkpoint-'));
  context.after(() => rm(root, { force: true, recursive: true }));
  const artifacts = join(root, 'artifacts');
  await mkdir(artifacts, { mode: 0o700 });
  const repositories = [];
  for (const id of ['one', 'two', 'three']) {
    const path = join(root, id);
    repositories.push({ id, path: id });
    await mkdir(path);
    await writeFile(join(path, 'arch.config.yaml'), JSON.stringify({ version: '0.1', namespace: id, application: `component:${id}/app`, defaults: { system: 'system:example/platform', owner: `group:${id}/team`, lifecycle: 'production' }, include: ['**/*.ts'], output: 'arch.catalog.yaml' }));
    await writeFile(join(path, 'app.ts'), '// @arch component app service -- Own component\n');
    await git(path, ['init', '-q']);
    await git(path, ['add', '.']);
    await git(path, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Fixture']);
  }
  const scope = join(root, 'scope.json');
  await writeFile(scope, JSON.stringify({ version: '1', roots: [], repositories, exclude: [], mode: 'plan', batchSize: 1, artifactDirectory: 'artifacts' }));
  const full = await rollout(scope, { aggregate: true });
  assert.equal(full.status, 'complete');
  const latest = join(artifacts, 'latest.json');
  const pinned = await readFile(latest);
  for (const [label, file, contents, expected] of [
    ['first', 'batch-1.json', undefined, /checkpoint.*batch-1\.json/i],
    ['middle', 'batch-2.json', undefined, /checkpoint.*batch-2\.json/i],
    ['last', 'batch-3.json', undefined, /checkpoint.*batch-3\.json/i],
    ['index', 'checkpoint.json', '{"payload":"changed"}', /checkpoint index is corrupt/i],
    ['old', 'checkpoint.json', '{"version":"1"}', /older unverified format/i],
    ['receipt', 'batch-2.json', '{}', /digest mismatch.*batch-2/i],
    ['extra', 'batch-4.json', '{}', /unlisted groups.*batch-4/i],
  ]) {
    const run = join(artifacts, `run-${label}`);
    await cp(full.run, run, { recursive: true });
    if (contents === undefined) await rm(join(run, file)); else await writeFile(join(run, file), contents);
    await assert.rejects(rollout(scope, { aggregate: true, resume: basename(run) }), expected);
    assert.deepEqual(await readFile(latest), pinned);
  }
  const before = new Set(await readdir(artifacts));
  const interrupted = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { dirname, join, basename } from 'node:path';
    const rename = fs.promises.rename;
    fs.promises.rename = async (from, to) => {
      if (basename(from) === 'checkpoint.next' && fs.existsSync(join(dirname(from), 'batch-1.json'))) process.exit(41);
      return rename(from, to);
    };
    syncBuiltinESMExports();
    const { rollout } = await import(process.argv[1]);
    await rollout(process.argv[2], { aggregate: true });
  `, new URL('../src/rollout.ts', import.meta.url).href, scope], { encoding: 'utf8' });
  assert.equal(interrupted.status, 41, interrupted.stderr);
  const [unsealed] = (await readdir(artifacts)).filter(name => !before.has(name));
  await assert.rejects(rollout(scope, { aggregate: true, resume: unsealed }), /checkpoint.*interrupted/i);
  assert.deepEqual(await readFile(latest), pinned);

  const paused = await rollout(scope, { aggregate: true, batches: 2 });
  assert.equal(paused.status, 'paused');
  assert.deepEqual(await readFile(latest), pinned);
  const processResult = spawnSync(process.execPath, [fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'aggregate', '--scope', scope, '--resume', basename(paused.run)], { encoding: 'utf8' });
  assert.equal(processResult.status, 0, processResult.stderr);
  const resumed = JSON.parse(processResult.stdout);
  assert.equal(resumed.reused, 2);
  assert.deepEqual(await readFile(join(resumed.run, 'combined.yaml')), await readFile(join(full.run, 'combined.yaml')));
});