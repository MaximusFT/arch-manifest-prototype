import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { audit } from './audit.ts';
import { maintain } from './maintenance.ts';
import { recoverMaintenance } from './maintenance-transaction.ts';
import { integrate } from './integration.ts';
import { diffCatalogs, mergeCatalogs } from './catalog.ts';
import { analyzeDrift } from './drift.ts';
import { catalogToMarkdown } from './explore.ts';
import { extractRepository } from './extract.ts';
import { canonicalLines, readArtifactFile } from './files.ts';
import { initializeRepository } from './init.ts';
import { rollout } from './rollout.ts';
import { catalogToMermaid } from './graph.ts';
import { serveMcp } from './mcp.ts';
import { querySnapshot } from './queries.ts';
import { loadSnapshot } from './snapshot.ts';
import { startViewer } from './view.ts';
import { encodeCatalogYaml, parseCatalogYaml, parseConfigYaml, readYamlFile, writeGeneratedCatalog } from './yaml.ts';

type ConsoleOutput = { stdout(text: string): void; stderr(text: string): void };
const usage = `Usage: arch <command> [options]
  init    --root <repo> --namespace <name> --application <name> --system <ref> --owner <ref>
  extract --root <repo> [--config arch.config.yaml]
  check   --root <repo> [--config arch.config.yaml]
  audit   --root <repo> --base <sha> (--head <sha> | --worktree) [--bindings <file.json>] [--strict] [--json]
      [--config <file.yaml>] [--base-app <git-relative-directory>] [--base-config <file.yaml>] [--verify-catalog]
  bindings plan --root <repo> --base <sha> (--head <sha> | --worktree) [--json]
  maintain --root <repo> --base <sha> --worktree [--bindings <file.json>] [--patch | --apply --expected <sha> --plan <id>]
  maintain recover --root <repo>
  integration <preview|install|remove> --root <repo>
  inventory --scope <file.json> [--repository <id>]
  aggregate --scope <file.json> [--repository <id> | --system <ref> | --slice <application-ref>] [--partial] [--batches <n>] [--resume <run-id>]
  diff    <before.yaml> <after.yaml> [--root <directory>]
  drift   <catalog.yaml>... --evidence <file.json> [--root <directory>]
  merge   <catalog.yaml>... [--root <directory>] [--output <file.yaml>]
  graph   <catalog.yaml>... [--root <directory>]
  explore <catalog.yaml>... [--root <directory>]
  view    [<catalog.yaml>... | --snapshot <snapshot.json>] [--root <directory>] [--port 4173] [--webmcp] [--preview <step.json>]
  query   --snapshot <snapshot.json> --tool <name> [--args <json>] [--root <directory>]
  mcp     --snapshot <snapshot.json> [--root <directory>]

Exit codes: 0 success; 1 stale catalog or unresolved strict audit; 2 invalid input or operation.
merge writes YAML to stdout unless --output is specified. diff and drift write JSON.
graph writes Mermaid; explore writes navigable Markdown to stdout.
init creates config only and never changes source code.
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
        evidence: { type: 'string' }, port: { type: 'string' }, snapshot: { type: 'string' },
        tool: { type: 'string' }, args: { type: 'string' }, webmcp: { type: 'boolean' }, preview: { type: 'string' },
        namespace: { type: 'string' }, application: { type: 'string' }, system: { type: 'string' }, owner: { type: 'string' },
        base: { type: 'string' }, head: { type: 'string' }, worktree: { type: 'boolean' }, bindings: { type: 'string' }, strict: { type: 'boolean' }, json: { type: 'boolean' },
        apply: { type: 'boolean' }, expected: { type: 'string' },
        plan: { type: 'string' }, patch: { type: 'boolean' },
        'base-app': { type: 'string' }, 'base-config': { type: 'string' },
        'verify-catalog': { type: 'boolean' },
        scope: { type: 'string' }, repository: { type: 'string' }, slice: { type: 'string' }, partial: { type: 'boolean' },
        resume: { type: 'string' }, batches: { type: 'string' },
      },
    });
    if (values.help || !positionals.length) {
      output.stdout(usage);
      return 0;
    }
    const [command, ...files] = positionals;
    if (values.patch && (command !== 'maintain' || files.length || values.apply)) throw new Error('--patch requires a read-only maintain preview');
    if (!['init', 'extract', 'check', 'audit', 'bindings', 'maintain', 'integration', 'inventory', 'aggregate', 'diff', 'drift', 'merge', 'graph', 'explore', 'view', 'query', 'mcp'].includes(command)) throw new Error(`Unknown command: ${command}`);
    if (values.snapshot !== undefined && (!['view', 'query', 'mcp'].includes(command) || files.length || !values.snapshot)) throw new Error('--snapshot replaces catalog files for view, query or mcp');
    if (values.webmcp && (command !== 'view' || !values.snapshot)) throw new Error('--webmcp requires view with --snapshot');
    if (values.preview !== undefined && (command !== 'view' || !values.snapshot || !values.preview)) throw new Error('--preview requires view with --snapshot');
    if (command !== 'query' && (values.tool !== undefined || values.args !== undefined)) throw new Error('--tool and --args are only valid for query');
    if (values.evidence !== undefined && command !== 'drift') throw new Error('--evidence is only valid for drift');
    if (values.port !== undefined && (command !== 'view' || !/^\d{1,5}$/.test(values.port) || Number(values.port) > 65535)) {
      throw new Error('--port is only valid for view and must be an integer from 0 to 65535');
    }
    if (values.config && !['extract', 'check', 'audit', 'bindings', 'maintain'].includes(command)) throw new Error('--config is only valid for extract/check/audit/bindings/maintain');
    if (!['audit', 'bindings'].includes(command) && (values['base-app'] !== undefined || values['base-config'] !== undefined)) throw new Error('--base-app and --base-config require audit or bindings plan');
    if (values.output && command !== 'merge') throw new Error('--output is only valid for merge; extract uses config.output');
    if (!['init', 'aggregate'].includes(command) && [values.namespace, values.application, values.system, values.owner].some(value => value !== undefined)) {
      throw new Error('--namespace/--application/--system/--owner are only valid for init');
    }
    const root = await realpath(values.root ?? process.cwd());
    if (command === 'maintain' && files.length === 1 && files[0] === 'recover') {
      output.stdout(`${JSON.stringify(await recoverMaintenance(root), null, 2)}\n`);
      return 0;
    }
    if (command === 'inventory' || command === 'aggregate') {
      if (!values.scope || files.length) throw new Error(`${command} requires --scope without positional files`);
      if (values.batches !== undefined && !/^[1-9]\d{0,3}$/.test(values.batches)) throw new Error('--batches requires a positive batch count');
      if (command === 'inventory' && (values.resume || values.batches)) throw new Error('--resume and --batches require aggregate');
      const result = await rollout(resolve(root, values.scope), { aggregate: command === 'aggregate', repository: values.repository, system: values.system, application: values.slice, partial: values.partial, resume: values.resume, batches: values.batches ? Number(values.batches) : undefined });
      output.stdout(`${JSON.stringify(result, null, 2)}\n`);
      return result.status === 'failed' ? 2 : 0;
    }
    if (command === 'integration') {
      const [mode] = files;
      if (files.length !== 1 || (mode !== 'preview' && mode !== 'install' && mode !== 'remove')) throw new Error('Choose integration preview, install or remove');
      output.stdout(`${JSON.stringify(await integrate(root, mode), null, 2)}\n`);
      return 0;
    }
    if (command === 'mcp') {
      if (!values.snapshot || files.length) throw new Error('mcp requires --snapshot without positional files');
      await serveMcp(await loadSnapshot(resolve(root, values.snapshot)), process.stdin, output.stdout);
      return 0;
    }
    if (command === 'query') {
      if (!values.snapshot || !values.tool) throw new Error('query requires --snapshot and --tool');
      const snapshot = await loadSnapshot(resolve(root, values.snapshot));
      output.stdout(`${JSON.stringify(querySnapshot(snapshot, values.tool, JSON.parse(values.args ?? '{}')), null, 2)}\n`);
      return 0;
    }
    if (command === 'view' && values.snapshot) {
      const snapshot = await loadSnapshot(resolve(root, values.snapshot));
      const preview = values.preview === undefined ? undefined : JSON.parse(await readArtifactFile(resolve(root, values.preview), 'JSON')) as unknown;
      const { url } = await startViewer([], values.port === undefined ? undefined : Number(values.port), snapshot, values.webmcp, preview);
      output.stdout(`Architecture viewer: ${url}\n`);
      return 0;
    }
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
    if (command === 'audit' || command === 'bindings') {
      if (!values.base || (command === 'audit' ? files.length : files.length !== 1 || files[0] !== 'plan')) throw new Error('Expected audit or bindings plan with --base');
      const { report } = await audit(root, undefined, { ...values, base: values.base, baseApp: values['base-app'], baseConfig: values['base-config'], verifyCatalog: values['verify-catalog'] });
      output.stdout(`${JSON.stringify(report, null, 2)}\n`);
      const staleCatalog = report.findings.some(finding => finding.kind === 'catalog-freshness');
      return staleCatalog || (values.strict && report.findings.some(finding => finding.status !== 'matched')) ? 1 : 0;
    }
    if (['extract', 'check', 'maintain'].includes(command)) {
      if (files.length) throw new Error(`${command} does not accept positional files`);
      const configLocation = await configFile(root, values.config ?? 'arch.config.yaml');
      const config = await parseConfigYaml(await readYamlFile(configLocation.path), configLocation.source, async (file, outputFile) => {
        const definition = await configFile(root, file);
        if (definition.path === configLocation.path || definition.path === resolve(root, outputFile)) {
          throw new Error('API definition cannot refer to the configuration or generated catalog');
        }
        return readArtifactFile(definition.path, 'API definition');
      });
      const destination = resolve(root, config.output);
      if (destination === configLocation.path) throw new Error('Generated output cannot replace the configuration');
      if (command === 'maintain') {
        if (!values.base) throw new Error(`${command} requires --base`);
        if (!values.worktree || values.head || (values.apply && (!values.expected || !values.plan))) throw new Error('maintain requires --worktree and --apply requires --expected and --plan');
        const options = { ...values, base: values.base };
        const result = await maintain(root, config, configLocation.source, options);
        if (values.patch && !values.json && 'patch' in result) {
          output.stdout(`Plan: ${result.planId}${result.blocked ? ' (blocked; inspect JSON findings)' : ''}\n${result.patch || 'No proposed edits.\n'}`);
        } else output.stdout(`${JSON.stringify(result, null, 2)}\n`);
        return values.strict && result.findings.some(finding => finding.status !== 'matched') ? 1 : 0;
      }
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
      if (canonicalLines(actual) !== text) {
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
    if (['graph', 'explore'].includes(command) && !files.length) throw new Error(`${command} requires at least one catalog file`);
    const paths = files.map(file => resolve(root, file));
    const catalogs = [];
    for (const path of paths) catalogs.push(await parseCatalogYaml(await readYamlFile(path), path));
    if (command === 'graph') {
      output.stdout(await catalogToMermaid(catalogs));
      return 0;
    }
    if (command === 'explore') {
      output.stdout(await catalogToMarkdown(catalogs));
      return 0;
    }
    if (command === 'view') {
      const { url } = await startViewer(catalogs, values.port === undefined ? undefined : Number(values.port));
      output.stdout(`Architecture viewer: ${url}\n`);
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
