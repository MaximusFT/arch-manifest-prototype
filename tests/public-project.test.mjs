import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

const project = fileURLToPath(new URL('../', import.meta.url));

async function textFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await textFiles(path));
    else if (/\.(ts|js|mjs|json|yaml|md|html|css)$/.test(entry.name)) files.push(path);
  }
  return files;
}

test('public documentation and source files contain no Cyrillic or workstation paths', async () => {
  const files = [join(project, 'README.md'), join(project, 'package.json')];
  for (const directory of ['src', 'scripts', 'tests', 'examples', '.agents', 'viewer']) {
    files.push(...await textFiles(join(project, directory)));
  }
  for (const path of files) {
    const content = await readFile(path, 'utf8');
    assert.doesNotMatch(content, /\p{Script=Cyrillic}/u, path);
    assert.doesNotMatch(content, /(?:\/Users|\/home)\/[a-zA-Z0-9_-]+\//, path);
  }
  const readme = await readFile(join(project, 'README.md'), 'utf8');
  assert.doesNotMatch(readme, /Discussion log|implementation checkpoint|installation consent/i);
  assert.match(readme, /^# Architecture Catalog Toolkit/);
});

test('ignore rules exclude artifacts and keep the source distribution', async () => {
  const execute = promisify(execFile);
  for (const path of [
    'node_modules/example.js', 'dist/index.js', '.demo/catalog.yaml', '.local/snapshot.json', 'coverage/report.json',
    'package.tgz', '.env.local', '.DS_Store', 'debug.log', 'build.tsbuildinfo',
    'examples/commerce/cart/arch.catalog.yaml', 'examples/commerce/cart/architecture.mmd',
  ]) {
    await execute('git', ['check-ignore', '--no-index', '-q', path], { cwd: project });
  }
  for (const path of [
    'src/catalog.ts', 'viewer/app.js', 'package-lock.json', 'catalog.schema.json', 'config.schema.json',
    '.agents/skills/architecture-catalog/SKILL.md', 'examples/commerce/cart/arch.config.yaml', '.env.example',
  ]) {
    await assert.rejects(execute('git', ['check-ignore', '--no-index', '-q', path], { cwd: project }), error => {
      assert.equal(error.code, 1, path);
      return true;
    });
  }
});