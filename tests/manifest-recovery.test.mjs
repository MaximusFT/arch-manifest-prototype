import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { recoverMaintenance, transact } from '../src/maintenance-transaction.ts';
import { sourceSupport } from '../src/source-support.ts';

const transactionUrl = new URL('../src/maintenance-transaction.ts', import.meta.url).href;
const writes = [
  { path: 'one.ts', before: 'before one\r\n', after: 'after one\r\n', mode: 0o640 },
  { path: 'two.ts', before: 'before two\n', after: 'after two\n', mode: 0o600 },
  { path: 'arch.bindings.json', before: undefined, after: '{}\n', mode: 0o600 },
  { path: 'arch.catalog.yaml', before: 'old\n', after: 'new\n', mode: 0o600 },
];

async function fixture(context) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'arch-recovery-'));
  context.after(() => rm(root, { force: true, recursive: true }));
  for (const entry of writes) if (entry.before !== undefined) {
    const path = join(root, entry.path);
    await writeFile(path, entry.before, { mode: entry.mode });
    if (process.platform !== 'win32') await chmod(path, entry.mode);
  }
  return root;
}

test('M-09 rolls back own files after an output conflict without overwriting concurrent bytes', async context => {
  const root = await fixture(context);
  await assert.rejects(transact(root, writes, async () => assert.fail('Unexpected verification'), async index => {
    if (index === 0) {
      await assert.rejects(transact(root, writes, async () => {}), { code: 'EEXIST' });
      await writeFile(join(root, 'arch.catalog.yaml'), 'concurrent\n');
    }
  }), /Concurrent edit/);
  assert.equal(await readFile(join(root, 'one.ts'), 'utf8'), writes[0].before);
  if (process.platform !== 'win32') assert.equal((await lstat(join(root, 'one.ts'))).mode & 0o777, 0o640);
  assert.equal(await readFile(join(root, 'two.ts'), 'utf8'), writes[1].before);
  assert.equal(await readFile(join(root, 'arch.catalog.yaml'), 'utf8'), 'concurrent\n');
  await assert.rejects(readFile(join(root, 'arch.bindings.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(root, '.arch-maintenance.lock')), { code: 'ENOENT' });
});

test('M-09 recovery refuses to undo a concurrent permissions change', { skip: process.platform === 'win32' }, async context => {
  const root = await fixture(context);
  const target = join(root, 'one.ts');
  await assert.rejects(transact(root, writes, async () => {}, async index => {
    assert.equal(index, 0);
    await chmod(target, 0o644);
    throw new Error('Failure after the first write');
  }), /Recovery preserved concurrent files: one.ts/);
  await assert.rejects(recoverMaintenance(root), /Maintenance process is still active/);
  assert.equal(await readFile(target, 'utf8'), writes[0].after);
  assert.equal((await lstat(target)).mode & 0o777, 0o644);
});

test('M-09 a new process recovers after abrupt exit following the first write', async context => {
  const root = await fixture(context);
  assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { transact } from ${JSON.stringify(transactionUrl)}; await transact(process.argv[1], JSON.parse(process.argv[2]), async () => {}, () => process.exit(37));`, root, JSON.stringify(writes)]), error => error.status === 37);
  assert.equal(await readFile(join(root, 'one.ts'), 'utf8'), writes[0].after);
  assert.equal((await recoverMaintenance(root)).recovered, true);
  assert.equal(await readFile(join(root, 'one.ts'), 'utf8'), writes[0].before);
  assert.equal((await recoverMaintenance(root)).recovered, false);
  await assert.rejects(readFile(join(root, '.arch-maintenance.lock')), { code: 'ENOENT' });
});

test('M-12 unrecognized languages have no source write or inferred call coverage', () => {
  assert.equal(sourceSupport('src/app.tsx').adapter, 'typescript');
  assert.deepEqual(sourceSupport('src/main.py'), { extension: 'py', adapter: null, inventory: true, declarations: 'yaml-only', discovery: 'unsupported', audit: 'unsupported', write: 'never', reason: 'No source adapter for this language; use native YAML declarations.' });
});