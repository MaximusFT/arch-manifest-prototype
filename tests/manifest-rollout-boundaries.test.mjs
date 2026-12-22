import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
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
});