import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { diffCatalogs, mergeCatalogs } from './catalog.ts';
import { analyzeDrift } from './drift.ts';
import { extractRepository } from './extract.ts';
import { readArtifactFile } from './files.ts';
import { initializeRepository } from './init.ts';
import { catalogToMermaid } from './graph.ts';
import { encodeCatalogYaml, parseCatalogYaml, parseConfigYaml, readYamlFile, writeGeneratedCatalog } from './yaml.ts';

type ConsoleOutput = { stdout(text: string): void; stderr(text: string): void };
const usage = `Usage: arch <command> [options]
  init    --root <repo> --namespace <name> --application <name> --system <ref> --owner <ref>
  extract --root <repo> [--config arch.config.yaml]
  check   --root <repo> [--config arch.config.yaml]
  diff    <before.yaml> <after.yaml> [--root <directory>]
  drift   <catalog.yaml>... --evidence <file.json> [--root <directory>]
  merge   <catalog.yaml>... [--root <directory>] [--output <file.yaml>]
  graph   <catalog.yaml>... [--root <directory>]

Exit codes: 0 success; 1 stale catalog (check); 2 invalid input or operation.
merge writes YAML to stdout unless --output is specified. diff and drift write JSON.
graph writes Mermaid to stdout. init creates config only and never changes source code.
`;

async function configFile(root: string, path: string): Promise<{ path: string; source: string }> {
  if (isAbsolute(path) || path.includes('\\') || path.split('/').some(segment => segment === '..' || segment === '.')) {
    throw new Error('Config path must be relative and inside the repository');
  }
  const candidate = resolve(root, path);
  if ((await lstat(candidate)).isSymbolicLink()) throw new Error('Config file must not be a symlink');
  const resolved = await realpath(candidate);
  const source = relative(root, resolved);
  if (resolved !== candidate || isAbsolute(source) || source === '..' || source.startsWith('../')) {
    throw new Error('Config path must not traverse a symlink or leave the repository');
  }
  return { path: resolved, source: source.replaceAll('\\', '/') };
}

export async function runCli(args: string[], output: ConsoleOutput = {
  stdout: text => process.stdout.write(text), stderr: text => process.stderr.write(text),
}): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args, allowPositionals: true, strict: true,
      options: {
        root: { type: 'string' }, config: { type: 'string' }, output: { type: 'string' }, help: { type: 'boolean' },
        evidence: { type: 'string' },
        namespace: { type: 'string' }, application: { type: 'string' }, system: { type: 'string' }, owner: { type: 'string' },
      },
    });
    if (values.help || !positionals.length) {
      output.stdout(usage);
      return 0;
    }
    const [command, ...files] = positionals;
    if (!['init', 'extract', 'check', 'diff', 'drift', 'merge', 'graph'].includes(command)) throw new Error(`Unknown command: ${command}`);
    if (values.evidence !== undefined && command !== 'drift') throw new Error('--evidence is only valid for drift');
    if (values.config && !['extract', 'check'].includes(command)) throw new Error('--config is only valid for extract/check');
    if (values.output && command !== 'merge') throw new Error('--output is only valid for merge; extract uses config.output');
    if (command !== 'init' && [values.namespace, values.application, values.system, values.owner].some(value => value !== undefined)) {
      throw new Error('--namespace/--application/--system/--owner are only valid for init');
    }
    const root = await realpath(values.root ?? process.cwd());
    if (command === 'init') {
      if (files.length) throw new Error('init does not accept positional files');
      const { namespace, application, system, owner } = values;
      if (!namespace || !application || !system || !owner) {
        throw new Error('init requires --namespace, --application, --system and --owner');
      }
      const config = await initializeRepository(root, { namespace, application, system, owner });
      output.stdout(`created: arch.config.yaml\nAdd @arch component ${config.application.split('/').at(-1)} <type> -- <description> at the application entry point, then run extract.\n`);
      return 0;
    }
    if (command === 'extract' || command === 'check') {
      if (files.length) throw new Error(`${command} does not accept positional files`);
      const configLocation = await configFile(root, values.config ?? 'arch.config.yaml');
      const config = await parseConfigYaml(await readYamlFile(configLocation.path), configLocation.source);
      const destination = resolve(root, config.output);
      if (destination === configLocation.path) throw new Error('Generated output cannot replace the configuration');
      const catalog = await extractRepository(root, config, configLocation.source);
      const text = await encodeCatalogYaml(catalog);
      if (command === 'extract') {
        const result = await writeGeneratedCatalog(destination, text);
        output.stdout(`${result}: ${config.output} (${catalog.length} entities)\n`);
        return 0;
      }
      let actual: string;
      try {
        actual = await readYamlFile(destination);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          output.stderr(`Missing generated catalog: ${config.output}. Run extract.\n`);
          return 1;
        }
        throw error;
      }
      if (actual !== text) {
        output.stderr(`Stale generated catalog: ${config.output}. Run extract.\n`);
        return 1;
      }
      output.stdout(`Current: ${config.output} (${catalog.length} entities)\n`);
      return 0;
    }
    if (command === 'diff' && files.length !== 2) throw new Error('diff requires exactly two catalog files');
    if (command === 'drift' && (!files.length || !values.evidence)) {
      throw new Error('drift requires at least one catalog file and --evidence <file.json>');
    }
    if (command === 'merge' && !files.length) throw new Error('merge requires at least one catalog file');
    if (command === 'graph' && !files.length) throw new Error('graph requires at least one catalog file');
    const paths = files.map(file => resolve(root, file));
    const catalogs = [];
    for (const path of paths) catalogs.push(await parseCatalogYaml(await readYamlFile(path), path));
    if (command === 'graph') {
      output.stdout(await catalogToMermaid(catalogs));
      return 0;
    }
    if (command === 'diff') {
      output.stdout(`${JSON.stringify(await diffCatalogs(catalogs[0], catalogs[1]), null, 2)}\n`);
      return 0;
    }
    if (values.evidence) {
      const path = resolve(root, values.evidence);
      const text = await readArtifactFile(path, 'JSON');
      let evidence: unknown;
      try {
        evidence = JSON.parse(text);
      } catch {
        throw new Error(`${path}: Invalid evidence JSON`);
      }
      output.stdout(`${JSON.stringify(await analyzeDrift(catalogs, evidence), null, 2)}\n`);
      return 0;
    }
    const merged = await mergeCatalogs(catalogs);
    const text = await encodeCatalogYaml(merged.entities);
    if (values.output) {
      if (isAbsolute(values.output) || !/^[a-z0-9][a-z0-9.-]*\.ya?ml$/.test(values.output)) {
        throw new Error('Merge output must be a YAML file name in --root');
      }
      const destination = resolve(root, values.output);
      if (paths.includes(destination)) throw new Error('Merge output cannot replace an input catalog');
      const result = await writeGeneratedCatalog(destination, text);
      output.stderr(`${result}: ${values.output} (${merged.entities.length} entities)\n`);
    } else output.stdout(text);
    if (merged.unresolved.length) output.stderr(`Unresolved architecture references: ${merged.unresolved.join(', ')}\n`);
    return 0;
  } catch (error) {
    output.stderr(`${error instanceof Error ? error.message : 'CLI operation failed'}\n`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}
