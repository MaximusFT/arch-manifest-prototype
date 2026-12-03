import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.ts';

const project = fileURLToPath(new URL('../', import.meta.url));
await mkdir(join(project, '.demo'), { recursive: true });
const root = await mkdtemp(join(project, '.demo/commerce-'));
await cp(join(project, 'examples/commerce'), root, { recursive: true });
const catalogs = [];
for (const repository of ['storefront', 'cart', 'pricing']) {
  const directory = join(root, repository);
  for (const command of ['extract', 'check']) {
    if (await runCli([command, '--root', directory]) !== 0) throw new Error(`Demo ${command} failed: ${repository}`);
  }
  catalogs.push(join(directory, 'arch.catalog.yaml'));
}
if (await runCli(['merge', ...catalogs, '--root', root, '--output', 'combined.yaml']) !== 0) throw new Error('Demo merge failed');
for (const [command, options, artifact] of [
  ['graph', [], 'architecture.mmd'],
  ['drift', ['--evidence', 'arch.evidence.json'], 'arch.drift.json'],
]) {
  let contents = '';
  const code = await runCli([command, 'combined.yaml', ...options, '--root', root], {
    stdout: text => { contents += text; }, stderr: text => process.stderr.write(text),
  });
  if (code !== 0) throw new Error(`Demo ${command} failed`);
  await writeFile(join(root, artifact), contents, { flag: 'wx' });
}
console.log(`Demo artifacts: ${root}\nCatalog: combined.yaml\nDiagram: architecture.mmd\nDrift report: arch.drift.json`);
