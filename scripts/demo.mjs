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
let diagram = '';
const code = await runCli(['graph', 'combined.yaml', '--root', root], {
  stdout: text => { diagram += text; }, stderr: text => process.stderr.write(text),
});
if (code !== 0) throw new Error('Demo graph failed');
await writeFile(join(root, 'architecture.mmd'), diagram, { flag: 'wx' });
console.log(`Demo artifacts: ${root}\nCatalog: combined.yaml\nDiagram: architecture.mmd`);