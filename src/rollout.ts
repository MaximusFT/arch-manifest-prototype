import { Ajv } from 'ajv';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checksum, git } from './audit.ts';
import { mergeCatalogs, type CatalogEntity } from './catalog.ts';
import { collectRepositorySources, extractCatalog } from './extract.ts';
import { canonicalLines, readArtifactFile } from './files.ts';
import { sourceSupport } from './source-support.ts';
import { identity } from './projection.ts';
import { edgeId, loadSnapshot } from './snapshot.ts';
import { encodeCatalogYaml, GENERATED_MARKER, parseCatalogYaml, parseConfigYaml } from './yaml.ts';
import { configLocations } from './locations.ts';

type Mode = 'inventory' | 'plan' | 'apply';
type Repository = { id: string; path?: string; remote?: string; revision?: string; config?: string; mode?: Mode; archived?: boolean; catalog?: string; sha256?: string };
type Scope = { version: '1'; roots: string[]; repositories: Repository[]; exclude: string[]; artifactDirectory: string | null; mode: Mode; batchSize?: number };
type App = { applicationId?: string; namespace?: string; config: string; directory: string; owner?: string; system?: string; status: string; reason?: string; annotations?: boolean; entities?: number; output?: string; sha256?: string; applied?: boolean };
type Input = { repositoryId: string; applicationId: string; namespace: string; config: string; revision: string; workingTree: boolean; file: string; sha256: string; entities: CatalogEntity[]; yaml: string; method: string };
type Repo = { repositoryId: string; path?: string; mode: Mode; status: string; reason?: string; branch?: string; revision?: string; workingTree?: boolean; languages?: string[]; sourceCoverage?: ReturnType<typeof sourceSupport>[]; managers?: string[]; ci?: string[]; existing?: string[]; apps: App[] };
type Options = { aggregate: boolean; repository?: string; system?: string; application?: string; partial?: boolean; resume?: string; batches?: number };
type BatchInput = Pick<Input, 'repositoryId' | 'applicationId' | 'config' | 'sha256'>;
type BatchReceipt = { repositories: string[]; inputs: BatchInput[]; processed: number; reused: number; rejected: number };
type Checkpoint = { version: '2'; toolkitVersion: string; scope: string; inFlight: number | null; batches: { file: string; sha256: string }[] };
const rootUrl = new URL('../', import.meta.url);
const validate = new Ajv().compile<Scope>(JSON.parse(await readFile(new URL('scope.schema.json', rootUrl), 'utf8')));
const version = (JSON.parse(await readFile(new URL('package.json', rootUrl), 'utf8')) as { version: string }).version;
const excluded = new Set(['.git', 'node_modules', 'vendor', 'dist', 'coverage', '.local', '.demo', '.cache', '__pycache__', 'build']);
const configName = /^arch(?:\.[a-zA-Z0-9_-]+)?\.config\.ya?ml$|^arch\.config(?:\.[a-zA-Z0-9_-]+)?\.ya?ml$/;
const normalize = (path: string) => path.replaceAll('\\', '/');
const inside = (root: string, path: string) => { const diff = normalize(relative(root, path)); return !isAbsolute(diff) && diff !== '..' && !diff.startsWith('../'); };
const probe = (path: string) => lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
const checkedPath = async (root: string, path: string) => {
  if (!path || isAbsolute(path) || path.includes('\\') || path.split('/').some(segment => !segment || segment === '.' || segment === '..')) throw new Error('Expected a relative file path inside the approved root');
  const file = resolve(root, path);
  if (!inside(root, file) || await realpath(file) !== file) throw new Error('Input escapes the approved root or traverses a symlink');
  return file;
};

async function durableWrite(path: string, text: string) {
  const file = await open(path, 'wx', 0o600);
  try { await file.writeFile(text); await file.sync(); } finally { await file.close(); }
}

async function syncDirectory(path: string) {
  if (process.platform === 'win32') return;
  const directory = await open(path, 'r');
  try { await directory.sync(); } finally { await directory.close(); }
}

async function writeCheckpoint(run: string, state: Checkpoint) {
  const next = join(run, 'checkpoint.next');
  const payload = JSON.stringify(state);
  await durableWrite(next, JSON.stringify({ payload, sha256: checksum(payload) }));
  await rename(next, join(run, 'checkpoint.json'));
  await syncDirectory(run);
}

async function readCheckpoint(run: string, scope: string, expectedGroups: string[][]) {
  const fail = (why: string): never => { throw new Error(`Checkpoint ${why}; inspect the expected inputs and explicitly start a new aggregate`); };
  const decode = async (file: string) => {
    try { return await readArtifactFile(await checkedPath(run, file), 'JSON'); }
    catch { return fail(`file ${file} is missing, unreadable or unsafe`); }
  };
  const parse = (text: string, name: string) => {
    try { return JSON.parse(text); } catch { return fail(`file ${name} contains invalid JSON`); }
  };
  const names = await readdir(run);
  if (names.includes('checkpoint.next')) return fail('index update was interrupted');
  const envelope = parse(await decode('checkpoint.json'), 'checkpoint.json');
  if (!envelope || typeof envelope.payload !== 'string' || envelope.sha256 !== checksum(envelope.payload)) return fail('index is corrupt or uses an older unverified format');
  const state: Checkpoint = parse(envelope.payload, 'checkpoint.json');
  if (!state || state.version !== '2' || state.toolkitVersion !== version || state.scope !== scope || !Array.isArray(state.batches) || state.batches.length > expectedGroups.length) return fail('scope or version differs');
  if (state.inFlight !== null) return fail('was interrupted mid-batch');
  const extra = new Set(names.filter(name => /^batch-.*\.json$/.test(name)));
  const inputs: BatchInput[] = [];
  const identities = new Set<string>();
  for (const [index, receipt] of state.batches.entries()) {
    const file = `batch-${index + 1}.json`;
    if (!receipt || receipt.file !== file || !extra.delete(file)) return fail(`cannot verify ${file}`);
    const text = await decode(file);
    if (checksum(text) !== receipt.sha256) return fail(`digest mismatch for ${file}`);
    const batch: BatchReceipt = parse(text, file);
    if (!batch || JSON.stringify(batch.repositories) !== JSON.stringify(expectedGroups[index]) || !Array.isArray(batch.inputs)) return fail(`membership mismatch for ${file}`);
    for (const input of batch.inputs) {
      if (!input || !batch.repositories.includes(input.repositoryId) || typeof input.config !== 'string' || typeof input.applicationId !== 'string' || !/^[a-f0-9]{64}$/.test(input.sha256)) return fail(`has an invalid input in ${file}`);
      const key = JSON.stringify([input.repositoryId, input.config]);
      if (identities.has(key)) return fail(`contains a duplicate input in ${file}`);
      identities.add(key);
      inputs.push(input);
    }
  }
  if (extra.size) return fail(`contains unlisted groups: ${[...extra].sort().join(', ')}`);
  return inputs;
}

export async function rollout(scopePath: string, options: Options) {
  if (!scopePath.endsWith('.json')) throw new Error('Expected an explicit JSON scope');
  if (await realpath(scopePath) !== scopePath) throw new Error('Scope path must not traverse symlinks');
  const scope: unknown = JSON.parse(await readArtifactFile(scopePath, 'JSON'));
  if (!validate(scope)) throw new Error('Invalid rollout scope; use scope.schema.json');
  if (options.system && options.application) throw new Error('Choose one slice: --system or --application');
  if (new Set(scope.repositories.map(repo => repo.id)).size !== scope.repositories.length) throw new Error('Duplicate repository IDs');
  if (scope.exclude.some(path => isAbsolute(path) || path.includes('\\') || path.split('/').some(segment => !segment || segment === '.' || segment === '..'))) throw new Error('Exclude paths must be relative');
  const base = dirname(scopePath);
  const roots = [...new Set(scope.roots.map(path => resolve(base, path)))].sort();
  const approved = [...roots, ...scope.repositories.flatMap(repo => repo.path && !repo.archived ? [resolve(base, repo.path)] : [])];
  let artifacts: string | undefined;
  if (scope.artifactDirectory) {
    const destination = resolve(base, scope.artifactDirectory);
    if (approved.some(root => inside(root, destination)) || inside(fileURLToPath(rootUrl), destination)) throw new Error('Artifact directory must be outside the approved source trees and toolkit');
    artifacts = destination;
    const details = await probe(artifacts);
    if (!details?.isDirectory() || await realpath(artifacts) !== artifacts) throw new Error('Create an explicit private artifact directory without symlinks first');
    if (process.platform !== 'win32' && (details.mode & 0o077) !== 0) throw new Error('Artifact directory must not be accessible to other users (chmod 700)');
  }
  if (options.aggregate && (!artifacts || scope.mode === 'inventory')) throw new Error('Aggregation requires plan/apply scope and a private artifact directory');
  const discovered = new Map<string, Repository>();
  const archived = new Set(scope.repositories.flatMap(repo => repo.archived && repo.path ? [resolve(base, repo.path)] : []));
  const inaccessible: Repo[] = [];
  const excludedPaths = new Set<string>();
  const unpacked = new Set<string>();
  const verifiedRoot = async (path: string) => (await probe(path))?.isDirectory() && await realpath(path) === path;
  for (const repo of scope.repositories) {
    if (repo.archived || !repo.path) {
      inaccessible.push({ repositoryId: repo.id, mode: 'inventory', status: repo.archived ? 'excluded' : 'inaccessible', reason: repo.archived ? 'Archived input' : 'Remote only; no clone is performed by this command', apps: [] });
      continue;
    }
    const path = resolve(base, repo.path);
    if (discovered.has(path)) throw new Error('Duplicate explicit checkout');
    discovered.set(path, repo);
  }
  let visited = 0;
  const scan = async (root: string, path: string, visit: (path: string, names: string[]) => Promise<boolean>) => {
    const stack = [path];
    while (stack.length) {
      const next = stack.pop()!;
      const rel = normalize(relative(root, next));
      if (rel && scope.exclude.some(value => rel === value || rel.startsWith(`${value}/`))) { excludedPaths.add(rel); continue; }
      if (++visited > 20000) throw new Error('Inventory exceeds 20000 directories; narrow the scope');
      const children = await readdir(next, { withFileTypes: true }).catch(error => {
        inaccessible.push({ repositoryId: `unreadable-${checksum(normalize(relative(root, next))).slice(0, 12)}`, mode: 'inventory', status: 'inaccessible', reason: `Directory unavailable: ${normalize(relative(root, next)) || '.'} (${error.code ?? 'unknown'})`, apps: [] });
        return [];
      });
      if (!await visit(next, children.map(entry => entry.name))) continue;
      for (const entry of children) if (entry.isDirectory() && !entry.isSymbolicLink() && !excluded.has(entry.name) && (!entry.name.startsWith('.') || entry.name === '.github' || entry.name === '.agents')) stack.push(join(next, entry.name));
    }
  };
  for (const [index, root] of roots.entries()) {
    if (!await verifiedRoot(root)) { inaccessible.push({ repositoryId: `scope-root-${index + 1}`, mode: 'inventory', status: 'inaccessible', reason: 'Missing or unsafe root', apps: [] }); continue; }
    await scan(root, root, async (path, children) => {
      if (archived.has(path)) return false;
      const portablePath = normalize(relative(root, path)) || basename(root);
      if (children.includes('.git')) {
        if (!discovered.has(path)) discovered.set(path, { id: `repo-${checksum(portablePath).slice(0, 16)}`, path });
      } else if (!unpacked.has(path) && ![...discovered.keys()].some(checkout => inside(checkout, path))) {
        const configs = children.filter(name => configName.test(name)).sort();
        if (configs.length) {
          unpacked.add(path);
          const reason = `No verified Git revision for ${portablePath}; authorize a checkout or explicitly exclude it`;
          inaccessible.push({ repositoryId: `unversioned-${checksum(portablePath).slice(0, 16)}`, path, mode: 'inventory', status: 'inaccessible', reason, apps: configs.map(config => ({ config, directory: '.', status: 'inaccessible', reason })) });
        }
      }
      return true;
    });
  }
  if (new Set([...discovered.values()].map(repo => repo.id)).size !== discovered.size) throw new Error('Checkout identities collide; assign distinct explicit repository IDs');
  let repos: Repo[] = inaccessible.filter(repo => !options.repository || repo.repositoryId === options.repository);
  const inputs: Input[] = [];
  const pending = [...discovered].filter(([, repo]) => !options.repository || repo.id === options.repository).sort((left, right) => left[1].id.localeCompare(right[1].id, 'en'));
  const size = scope.batchSize ?? 3;
  const scopeIdentity = checksum(JSON.stringify({ roots, repositories: pending.map(([path, { revision: _revision, sha256: _digest, ...repo }]) => [path, repo]), exclude: [...scope.exclude].sort(), mode: scope.mode, size, repository: options.repository, system: options.system, application: options.application, partial: Boolean(options.partial) }));
  const batchResults: BatchReceipt[] = [];
  const groups = Array.from({ length: Math.ceil(pending.length / size) }, (_, index) => pending.slice(index * size, (index + 1) * size).map(([, repo]) => repo.id));
  const totals = { processed: 0, reused: 0, rejected: 0 };
  const revalidate: (() => Promise<void>)[] = [];
  let prior: string | undefined;
  let expectedInputs: BatchInput[] = [];
  if (options.resume) {
    if (!artifacts || !/^run-[a-zA-Z0-9]+$/.test(options.resume)) throw new Error('Resume requires an earlier run name in the approved artifact directory');
    const candidate = resolve(artifacts, options.resume);
    expectedInputs = await readCheckpoint(candidate, scopeIdentity, groups);
    prior = candidate;
  }
  const checkpoint: Checkpoint = { version: '2', toolkitVersion: version, scope: scopeIdentity, inFlight: null, batches: [] };
  const priorInputs = new Map(expectedInputs.map(input => [JSON.stringify([input.repositoryId, input.config]), input]));
  const run = artifacts ? await mkdtemp(join(artifacts, 'run-')) : undefined;
  if (run && options.aggregate) {
    await mkdir(join(run, 'cache'), { mode: 0o700 });
    await writeCheckpoint(run, checkpoint);
  }
  const inspectRepository = async ([path, candidate]: [string, Repository]) => {
    const repo: Repo = { repositoryId: candidate.id, path, mode: limitMode(scope.mode, candidate.mode), status: 'new', apps: [] };
    repos.push(repo);
    try {
      if (!await verifiedRoot(path)) throw new Error('Missing or unsafe checkout');
      const metadata = await probe(join(path, '.git'));
      if (!metadata || metadata.isSymbolicLink() || (!metadata.isFile() && !metadata.isDirectory())) throw new Error('Expected an explicit Git working tree');
      const top = (await git(path, ['rev-parse', '--show-toplevel'])).trim();
      if (await realpath(top) !== path) throw new Error('Git root does not match the authorized checkout');
      repo.revision = (await git(path, ['rev-parse', 'HEAD'])).trim();
      repo.branch = (await git(path, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      const status = () => git(path, ['status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=all']);
      const initialStatus = await status();
      repo.workingTree = Boolean(initialStatus.trim());
      if (candidate.revision && candidate.revision !== repo.revision) throw new Error('Expected SHA does not match checkout');
      const boundaries = new Set([...discovered.keys(), ...archived].filter(nested => nested !== path && inside(path, nested)));
      const unverified = new Set<string>();
      const links = (await git(path, ['ls-files', '--stage', '-z'])).split('\0').flatMap(entry => {
        const gitlink = /^160000 [a-f0-9]+ \d\t(.+)$/.exec(entry);
        return gitlink ? [gitlink[1]] : [];
      });
      const explicitlyExcluded = (directory: string) => [path, ...roots.filter(root => inside(root, path))].some(root => {
        const name = normalize(relative(root, directory));
        return scope.exclude.some(exclude => name === exclude || name.startsWith(`${exclude}/`));
      });
      for (const link of links) {
        const child = resolve(path, link);
        if (!inside(path, child) || child === path) throw new Error('Invalid gitlink path');
        boundaries.add(child);
        if (!discovered.has(child) && !archived.has(child) && !explicitlyExcluded(child)) unverified.add(normalize(relative(path, child)));
      }
      const configurations: string[] = [];
      const existing = new Set<string>(), languages = new Set<string>(), managers = new Set<string>(), ci = new Set<string>();
      await scan(path, path, async (directory, names) => {
        if (directory !== path && (names.includes('.git') || boundaries.has(directory))) {
          boundaries.add(directory);
          if (!discovered.has(directory) && !archived.has(directory) && !explicitlyExcluded(directory)) unverified.add(normalize(relative(path, directory)));
          return false;
        }
        for (const name of names) {
          const relativePath = normalize(relative(path, join(directory, name)));
          if (configName.test(name)) configurations.push(relativePath);
          if (/\.(?:[cm]?[tj]s|[tj]sx|py|java|go|rb|cs|rs)$/.test(name)) languages.add(name.split('.').at(-1)!);
          if (['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock', 'go.mod', 'pyproject.toml', 'pom.xml'].includes(name)) managers.add(name);
          if (relativePath.startsWith('.github/workflows/') || ['Jenkinsfile', '.gitlab-ci.yml', 'azure-pipelines.yml'].includes(name)) ci.add(relativePath);
          if (/^(?:arch\.catalog|catalog-info)\.ya?ml$/.test(name) || ['AGENTS.md', 'SKILL.md', 'arch.bindings.json'].includes(name)) existing.add(relativePath);
        }
        return true;
      });
      repo.languages = [...languages].sort(); repo.managers = [...managers].sort(); repo.ci = [...ci].sort(); repo.existing = [...existing].sort();
      repo.sourceCoverage = repo.languages.map(language => sourceSupport(`file.${language}`));
      if (!configurations.length && !candidate.config) repo.status = repo.existing.some(file => basename(file).startsWith('catalog-info')) ? 'manual-only' : repo.languages.length ? 'new' : 'unsupported';
      const outputs = new Set<string>();
      for (const file of (candidate.config ? [candidate.config] : configurations).sort()) {
        const app: App = { config: file, directory: normalize(dirname(file)), status: 'new' };
        repo.apps.push(app);
        try {
          const location = await checkedPath(path, file);
          if (!/\.ya?ml$/.test(file)) throw new Error('Expected an explicit YAML config');
          const appRoot = dirname(location);
          if ([...boundaries].some(boundary => inside(boundary, appRoot))) throw new Error('Config belongs to a different checkout');
          const configText = await readArtifactFile(location, 'YAML');
          const definitions: [string, string][] = [];
          const config = await parseConfigYaml(configText, basename(file), async (definition, output) => {
            if ([basename(file), output].includes(definition)) throw new Error('Invalid API definition path');
            const resolved = await checkedPath(appRoot, definition);
            if ([...boundaries].some(boundary => inside(boundary, resolved))) throw new Error('API definition belongs to a different checkout');
            const text = await readArtifactFile(resolved, 'API definition');
            definitions.push([definition, checksum(text)]);
            return text;
          });
          app.applicationId = config.application;
          app.namespace = config.namespace; app.owner = config.defaults.owner; app.system = config.defaults.system;
          if (outputs.has(resolve(appRoot, config.output))) throw new Error('Multiple configs claim the same output');
          outputs.add(resolve(appRoot, config.output));
          app.output = config.output;
          const output = await probe(resolve(appRoot, config.output));
          const existing = output && await readArtifactFile(await checkedPath(appRoot, config.output), 'YAML');
          const nestedPatterns = [...boundaries].filter(boundary => inside(appRoot, boundary)).map(boundary => `${normalize(relative(appRoot, boundary))}/**`);
          const sources = await collectRepositorySources(appRoot, { ...config, exclude: [...(config.exclude ?? []), ...nestedPatterns] }, basename(file));
          const key = `${candidate.id}-${checksum(file).slice(0, 16)}`;
          const fingerprint = checksum(JSON.stringify([repo.revision, checksum(configText), definitions.sort(), nestedPatterns.sort(), sources.map(source => [source.path, checksum(source.text)])]));
          let entities: CatalogEntity[] | undefined;
          let generated: string | undefined;
          const previousInput = priorInputs.get(JSON.stringify([candidate.id, file]));
          if (prior && previousInput) {
            const metadata = join(prior, 'cache', `${key}.json`);
            if (await probe(metadata) || await probe(join(prior, 'cache', `${key}.yaml`))) {
              try {
                const cached = JSON.parse(await readArtifactFile(await checkedPath(prior, `cache/${key}.json`), 'JSON'));
                if (!cached || cached.version !== '1' || cached.fingerprint !== fingerprint || cached.revision !== repo.revision || cached.applicationId !== config.application) throw new Error('Checkpoint metadata or inputs changed');
                const bytes = await readArtifactFile(await checkedPath(prior, `cache/${key}.yaml`), 'YAML');
                if (checksum(bytes) !== cached.sha256 || cached.sha256 !== previousInput.sha256) throw new Error('Cached output changed');
                entities = await parseCatalogYaml(bytes);
                generated = bytes;
                totals.reused++;
                revalidate.push(async () => {
                  const rebuilt = await encodeCatalogYaml(await extractCatalog(sources, config, basename(file), configLocations.get(config)));
                  if (rebuilt !== bytes) throw new Error(`Checkpoint declaration content failed revalidation: ${candidate.id}/${file}`);
                });
              } catch { totals.rejected++; }
            } else totals.rejected++;
          }
          if (!entities || generated === undefined) {
            entities = await extractCatalog(sources, config, basename(file), configLocations.get(config));
            generated = await encodeCatalogYaml(entities);
            totals.processed++;
          }
          app.annotations = entities.some(entity => entity.spec.architecture.source.path !== basename(file));
          app.entities = entities.length;
          app.status = existing === undefined ? 'new' : !canonicalLines(existing).startsWith(`${GENERATED_MARKER}\n`) ? 'manual-only' : canonicalLines(existing) === generated ? 'existing-current' : 'legacy';
          if (!options.aggregate || repo.mode === 'inventory') continue;
          if (candidate.catalog && !/\.ya?ml$/.test(candidate.catalog)) throw new Error('Expected a YAML catalog artifact');
          const yaml = candidate.catalog ? await readArtifactFile(await checkedPath(path, candidate.catalog), 'YAML') : generated;
          const sha256 = checksum(yaml);
          if (candidate.catalog && (candidate.sha256 !== sha256 || yaml !== generated)) throw new Error('Provided artifact digest or declared bytes do not match this checkout');
          if ((await git(path, ['rev-parse', 'HEAD'])).trim() !== repo.revision || await status() !== initialStatus) throw new Error('Checkout changed during generation');
          if (run) {
            await durableWrite(join(run, 'cache', `${key}.yaml`), generated);
            await durableWrite(join(run, 'cache', `${key}.json`), JSON.stringify({ version: '1', fingerprint, sha256: checksum(generated), revision: repo.revision, applicationId: config.application }));
          }
          app.sha256 = sha256;
          inputs.push({ repositoryId: candidate.id, applicationId: config.application, namespace: config.namespace, config: file, revision: repo.revision, workingTree: repo.workingTree, file: `inputs/${key}.yaml`, sha256, entities, yaml, method: candidate.catalog ? 'verified-artifact' : 'extract-in-memory' });
          if (repo.mode === 'apply') app.reason = 'No source writes by aggregator; use explicit maintain/integration/extract in the approved checkout';
        } catch (error) { app.status = 'inaccessible'; app.reason = error instanceof Error ? error.message : 'App validation failed'; }
      }
      if (repo.apps.length) repo.status = repo.apps.some(app => app.status === 'inaccessible') ? 'inaccessible' : repo.apps.some(app => app.status === 'legacy') ? 'legacy' : repo.apps.every(app => app.status === 'existing-current') ? 'existing-current' : repo.apps.some(app => app.status === 'manual-only') ? 'manual-only' : 'new';
      if (unverified.size) { repo.status = 'inaccessible'; repo.reason = `Unverified nested checkouts or gitlinks: ${[...unverified].sort().join(', ')}`; }
    } catch (error) { repo.status = 'inaccessible'; repo.reason = error instanceof Error ? error.message : 'Checkout inspection failed'; }
  };
  for (let index = 0; index < pending.length; index += size) {
    const batch = pending.slice(index, index + size);
    const previous = { ...totals };
    if (run && options.aggregate) {
      checkpoint.inFlight = batchResults.length + 1;
      await writeCheckpoint(run, checkpoint);
    }
    await Promise.all(batch.map(inspectRepository));
    const repositories = batch.map(([, repo]) => repo.id);
    const batchInputs = inputs.filter(input => repositories.includes(input.repositoryId)).sort((left, right) => left.file.localeCompare(right.file, 'en')).map(({ repositoryId, config, applicationId, sha256 }) => ({ repositoryId, config, applicationId, sha256 }));
    const result = { repositories, inputs: batchInputs, processed: totals.processed - previous.processed, reused: totals.reused - previous.reused, rejected: totals.rejected - previous.rejected };
    batchResults.push(result);
    if (run && options.aggregate) {
      const file = `batch-${batchResults.length}.json`;
      const text = JSON.stringify(result);
      await syncDirectory(join(run, 'cache'));
      await durableWrite(join(run, file), text);
      await syncDirectory(run);
      checkpoint.batches.push({ file, sha256: checksum(text) });
      checkpoint.inFlight = null;
      await writeCheckpoint(run, checkpoint);
    }
    if (options.batches === batchResults.length && index + size < pending.length) return { status: 'paused', run, batches: batchResults, ...totals, remainingRepositories: pending.length - index - size };
  }
  repos = [...new Set([...repos, ...inaccessible.filter(repo => !options.repository || repo.repositoryId === options.repository)])].sort((left, right) => left.repositoryId.localeCompare(right.repositoryId, 'en'));
  inputs.sort((left, right) => left.file.localeCompare(right.file, 'en'));
  const inventory = { version: '1', toolkitVersion: version, groups: batchResults.length, batches: batchResults, ...totals, repositories: repos, excludedPaths: [...excludedPaths].sort(), coverage: { repositories: repos.length, applications: repos.reduce((sum, repo) => sum + repo.apps.length, 0), issuedInputs: inputs.length } };
  if (!artifacts || !run) return { ...inventory, status: 'inventory' };
  const json = (file: string, value: unknown) => writeFile(join(run, file), `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  await json('inventory.json', inventory);
  if (!options.aggregate) return { ...inventory, run, status: 'inventory' };
  const skipped = repos.filter(repo => repo.status !== 'excluded' && (repo.status === 'inaccessible' || !inputs.some(input => input.repositoryId === repo.repositoryId))).map(repo => ({ repositoryId: repo.repositoryId, reason: repo.reason ?? repo.status }));
  const inputKey = ({ repositoryId, config, applicationId }: typeof expectedInputs[number]) => JSON.stringify([repositoryId, config, applicationId]);
  const present = new Set(inputs.map(inputKey));
  for (const input of expectedInputs) if (!present.has(inputKey(input))) skipped.push({ repositoryId: input.repositoryId, reason: `Previously issued input is absent: ${input.config} (${input.applicationId})` });
  const locations = new Map<string, Input>();
  const conflicts: { ref: string; first: string; second: string }[] = [];
  for (const input of inputs) for (const entity of input.entities) {
    const ref = identity(entity);
    const other = locations.get(ref);
    if (other) conflicts.push({ ref, first: `${other.repositoryId}/${other.config}`, second: `${input.repositoryId}/${input.config}` });
    else locations.set(ref, input);
  }
  const fail = async (reason: string) => { await json('journal.json', { status: 'failed', reason, skipped, conflicts }); return { ...inventory, run, status: 'failed', reason }; };
  if (conflicts.length) return fail('Duplicate refs; see both declaring inputs in journal.json');
  if (skipped.length && !options.partial) return fail('Incomplete input; rerun with --partial to produce an explicitly partial slice');
  if (totals.rejected && revalidate.length) {
    try { for (const verify of revalidate) await verify(); }
    catch (error) { return fail(error instanceof Error ? error.message : 'Checkpoint revalidation failed'); }
    await json('revalidation.json', { inputs: revalidate.length, reason: 'Rejected checkpoint input; rechecked all reused inputs because an affected dependency may previously have been unresolved.' });
  }
  const selected = new Set(inputs.filter(input => options.application ? input.applicationId === options.application : options.system ? input.entities.some(entity => entity.spec.system === options.system || identity(entity) === options.system) : true));
  if (options.application) {
    const queue = [...selected];
    for (const item of queue) for (const entity of item.entities) {
      const refs = [...(entity.spec.dependsOn ?? []), ...(entity.spec.consumesApis ?? []), ...(entity.spec.providesApis ?? []), ...[entity.spec.system, entity.spec.subcomponentOf], ...(entity.spec.architecture.interactions ?? []).map(edge => edge.target)];
      for (const ref of refs) { const target = ref && locations.get(ref); if (target && !selected.has(target)) { selected.add(target); queue.push(target); } }
    }
  }
  if (!selected.size) return fail('No selected valid inputs');
  const filtered = inputs.filter(input => selected.has(input));
  try {
    const merged = await mergeCatalogs(filtered.map(input => input.entities));
    const combined = await encodeCatalogYaml(merged.entities);
    await mkdir(join(run, 'inputs'));
    for (const input of filtered) await writeFile(join(run, input.file), input.yaml, { flag: 'wx', mode: 0o600 });
    await writeFile(join(run, 'combined.yaml'), combined, { flag: 'wx', mode: 0o600 });
    const manifest = filtered.map(({ entities, yaml: _yaml, ...input }) => ({ ...input, entities: entities.length, toolkitVersion: version }));
    const origin = (ref: string, source: { path: string; line: number }) => { const input = locations.get(ref)!; return { repositoryId: input.repositoryId, applicationId: input.applicationId, config: input.config, revision: input.revision, ...source }; };
    const provenance = { entities: Object.fromEntries(merged.entities.map(entity => [identity(entity), origin(identity(entity), entity.spec.architecture.source)])), edges: Object.fromEntries(merged.edges.map(edge => [edgeId(edge), origin(edge.source, edge.sourceLocation)])) };
    const partial = skipped.length > 0 || Boolean(options.repository || options.system || options.application);
    await json('manifest.json', { version: '1', partial, counted: manifest.length, omitted: inputs.length - manifest.length, skipped, inputs: manifest, unresolved: merged.unresolved, missingProviders: merged.contracts.filter(binding => binding.status === 'missing-provider') });
    await json('provenance.json', provenance);
    let snapshot = false;
    if (filtered.length <= 32 && filtered.reduce((sum, input) => sum + Buffer.byteLength(input.yaml), 0) <= 32 * 1024 * 1024) {
      await json('snapshot.json', { version: '0.1', inputs: manifest.map(input => ({ file: input.file, repository: basename(input.file, '.yaml'), revision: input.revision, workingTree: input.workingTree, sha256: input.sha256 })) });
      await loadSnapshot(join(run, 'snapshot.json'));
      snapshot = true;
    }
    if (!partial) {
      await writeFile(join(run, 'latest.json'), JSON.stringify({ run: basename(run), sha256: checksum(combined) }), { flag: 'wx', mode: 0o600 });
      const previous = await probe(join(artifacts, 'latest.json'));
      if (previous && (!previous.isFile() || previous.isSymbolicLink())) throw new Error('Latest marker is not a regular file');
      await json('journal.json', { status: 'complete', partial, snapshot, included: manifest.length, skipped });
      await rename(join(run, 'latest.json'), join(artifacts, 'latest.json'));
    } else await json('journal.json', { status: 'complete', partial, snapshot, included: manifest.length, skipped });
    return { ...inventory, status: partial ? 'partial' : 'complete', run, included: manifest.length, snapshot };
  } catch (error) {
    const reason = `${error instanceof Error ? error.message : 'Aggregation failed'}; request a smaller --system or --application slice if a limit was reached`;
    if (await probe(join(run, 'journal.json'))) {
      await json('failure.json', { status: 'failed', reason, skipped, conflicts });
      return { ...inventory, run, status: 'failed', reason };
    }
    return fail(reason);
  }
}

function limitMode(scope: Mode, repo?: Mode): Mode {
  const modes: Mode[] = ['inventory', 'plan', 'apply'];
  return modes[Math.min(modes.indexOf(scope), modes.indexOf(repo ?? scope))];
}
