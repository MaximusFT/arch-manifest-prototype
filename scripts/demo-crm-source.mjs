import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../src/cli.ts';
import { buildCrmSite } from './build-crm-site.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const sourceRoot = join(project, 'examples/crm-source');
export const repositories = ['workspace', 'core', 'integrations'];

export async function buildCrmSource(output, fixtures = sourceRoot, revisionInfo) {
  const revision = revisionInfo ?? {
    revision: execFileSync('git', ['-C', project, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    workingTree: fixtures !== sourceRoot || Boolean(execFileSync('git', ['-C', project, 'status', '--porcelain', '--', 'examples/crm-source'], { encoding: 'utf8' }).trim()),
  };
  const repos = join(output, 'repositories');
  const site = join(output, 'site');
  await cp(fixtures, repos, { recursive: true, errorOnExist: true, force: false });
  await mkdir(site);
  const inputs = [];
  for (const repository of repositories) {
    const root = join(repos, repository);
    for (const command of ['extract', 'check']) if (await runCli([command, '--root', root]) !== 0) throw new Error(`${command} failed for ${repository}`);
    inputs.push({ yaml: await readFile(join(root, 'arch.catalog.yaml'), 'utf8'), ...revision });
  }
  await buildCrmSite(site, inputs, join(repos, 'workspace'), { ...revision, storyMode: fixtures === sourceRoot ? 'strict' : 'optional' });
  return { repos, site };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  const demo = join(project, '.demo');
  await mkdir(demo, { recursive: true });
  const output = values.output ? resolve(values.output) : await mkdtemp(join(demo, 'crm-source-'));
  if (values.output) await mkdir(output);
  const result = await buildCrmSource(output);
  console.log(`Sources: ${result.repos}\nStatic viewer: ${result.site}\nNode: npm run --silent arch -- view --snapshot ${JSON.stringify(join(result.site, 'snapshot.json'))}`);
}