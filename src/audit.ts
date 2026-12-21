import ts from 'typescript';
import { Ajv } from 'ajv';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { posix, resolve, relative, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { identity } from './projection.ts';
import { extractFile, type SourceInput } from './extract.ts';
import { readArtifactFile } from './files.ts';
import type { RepoConfig } from './catalog.ts';

const execute = promisify(execFile);
const sha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const script = /\.(?:[cm]?[tj]s|[tj]sx)$/i;
const skipped = /(?:^|\/)(?:\.git|node_modules|dist|coverage|vendor|\.local|\.demo)(?:\/|$)/;
const sourcePath = /^(?:[\w.-]+\/)*[\w.-]+$/;
const safePath = (path: string) => sourcePath.test(path) && !path.split('/').some(segment => segment === '.' || segment === '..');
type Binding = { module: string; export: string; member: string; ref: string; type: 'calls' | 'reads' | 'writes'; operation?: string; responseType?: string; selectArgument?: number };
type Mapping = { version: '1'; bindings: Binding[]; managed?: string[] };
type Fact = { ref: string; target: string; type: Binding['type']; operation?: string; responseType?: string; path: string; line: number; used: Set<string>; selected?: string[]; incomplete: boolean };
type Finding = { status: 'matched' | 'stale' | 'needs-review' | 'unsupported'; kind: string; path: string; line?: number; ref?: string; target?: string; operation?: string; direction?: 'response'; field?: string; reason: string; action: string };
type Edit = { path: string; line: number; before: string; after: string; digest: string };
const object = (properties: Record<string, object>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });
const label = { type: 'string', minLength: 1, maxLength: 200 };
const validate = new Ajv().compile<Mapping>(object({ version: { const: '1' }, managed: { type: 'array', maxItems: 1000, uniqueItems: true, items: { type: 'string', pattern: '^component:[a-z0-9._-]+/[a-z0-9._-]+$' } }, bindings: { type: 'array', maxItems: 1000, items: object({
  module: label, export: label, member: label, ref: label, type: { enum: ['calls', 'reads', 'writes'] }, operation: label, responseType: label, selectArgument: { type: 'integer', minimum: 0, maximum: 10 },
}, ['module', 'export', 'member', 'ref', 'type']) } }, ['version', 'bindings']));

export const checksum = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

export async function git(root: string, args: string[], maxBuffer = 16 * 1024 * 1024) {
  try {
    return (await execute('git', ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-C', root, ...args], { encoding: 'utf8', maxBuffer, timeout: 20000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' } })).stdout;
  } catch { throw new Error(`Git ${args[0]} failed; verify revisions, shallow history and local object availability.`); }
}

export async function revision(root: string, value: string) {
  if (!sha.test(value)) throw new Error('Expected a full commit SHA');
  return (await git(root, ['rev-parse', '--verify', `${value}^{commit}`])).trim();
}

async function mapping(read: (path: string) => Promise<string | undefined>, file: string): Promise<Mapping> {
  if (!safePath(file) || !file.endsWith('.json') || skipped.test(file)) throw new Error('Bindings must be a relative JSON file inside the repository');
  let value: unknown;
  try { value = JSON.parse((await read(file)) ?? ''); } catch { throw new Error('Missing or malformed audit bindings JSON'); }
  if (!validate(value)) throw new Error('Invalid audit bindings schema');
  const keys = new Set();
  for (const entry of value.bindings) {
    const key = JSON.stringify([entry.module, entry.export, entry.member]);
    const kind = entry.type === 'calls' ? 'api' : 'resource';
    if (!safePath(entry.module) || !script.test(entry.module) || skipped.test(entry.module) || keys.has(key) || !new RegExp(`^${kind}:[a-z0-9._-]+/[a-z0-9._-]+$`).test(entry.ref) ||
      (entry.type === 'calls' ? !entry.operation || /\s/.test(entry.operation) : entry.operation || entry.responseType || entry.selectArgument !== undefined)) throw new Error('Invalid or duplicate audit binding');
    keys.add(key);
  }
  return value;
}

function scan(input: SourceInput, config: RepoConfig, map: Mapping, checker: ts.TypeChecker, source: ts.SourceFile) {
  const declared = extractFile(input, config).filter(entity => entity.kind === 'Component');
  const facts: Fact[] = [];
  const findings: Finding[] = [];
  const outputs = new Map<ts.Symbol, Fact>();
  const line = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const owner = (node: ts.Node) => [...declared].reverse().find(entity => entity.spec.architecture.source.line <= line(node));
  const report = (node: ts.Node, reason: string) => findings.push({ status: 'needs-review', kind: 'unmapped-code', path: input.path, line: line(node), ref: owner(node) && identity(owner(node)!), reason, action: 'Review the code and confirm a local binding or leave it unclassified.' });
  const bindings = (node: ts.Identifier) => {
    const symbol = checker.getSymbolAtLocation(node);
    const declaration = symbol?.declarations?.find(ts.isImportSpecifier);
    if (!declaration) return [];
    const importNode = declaration.parent.parent.parent;
    if (!ts.isImportDeclaration(importNode) || !ts.isStringLiteral(importNode.moduleSpecifier) || !importNode.moduleSpecifier.text.startsWith('.')) return [];
    const module = posix.normalize(posix.join(posix.dirname(input.path), importNode.moduleSpecifier.text));
    return map.bindings.filter(entry => (entry.module === module || entry.module.replace(script, '') === module || entry.module.replace(script, '.js') === module) && entry.export === (declaration.propertyName?.text ?? declaration.name.text));
  };
  const destructure = (name: ts.BindingName, fact: Fact, prefix = '') => {
    if (!ts.isObjectBindingPattern(name)) { fact.incomplete = true; return; }
    for (const entry of name.elements) {
      const key = entry.propertyName ?? entry.name;
      if (entry.dotDotDotToken || !(ts.isIdentifier(key) || ts.isStringLiteral(key))) { fact.incomplete = true; continue; }
      const path = `${prefix}${key.text}`;
      if (ts.isIdentifier(entry.name)) fact.used.add(path);
      else destructure(entry.name, fact, `${path}.`);
    }
  };
  const inspect = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const target = node.expression;
      if ((ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) && ts.isIdentifier(target.expression)) {
        const options = bindings(target.expression);
        const member = ts.isPropertyAccessExpression(target) ? target.name.text : ts.isStringLiteral(target.argumentExpression) ? target.argumentExpression.text : undefined;
        const binding = options.find(entry => entry.member === member);
        const entity = owner(node);
        if (options.length && (!binding || !entity)) report(node, 'Unknown member or missing business module boundary.');
        if (binding && entity) {
          const selection = binding.selectArgument === undefined ? undefined : node.arguments[binding.selectArgument];
          const strings = selection && ts.isArrayLiteralExpression(selection) ? selection.elements.filter(ts.isStringLiteral) : undefined;
          const selected = selection && ts.isArrayLiteralExpression(selection) && strings?.length === selection.elements.length ? strings.map(item => item.text) : undefined;
          const fact: Fact = { ref: identity(entity), target: binding.ref, type: binding.type, operation: binding.operation, responseType: binding.responseType, path: input.path, line: line(node), used: new Set(), selected, incomplete: Boolean(binding.selectArgument !== undefined && !selected) };
          facts.push(fact);
          if (binding.type === 'calls') {
            let value: ts.Node = node;
            while (ts.isAwaitExpression(value.parent) || ts.isParenthesizedExpression(value.parent)) value = value.parent;
            const parent = value.parent;
            if (ts.isVariableDeclaration(parent) && parent.initializer === value) {
              if (ts.isIdentifier(parent.name)) {
                const symbol = checker.getSymbolAtLocation(parent.name);
                if (symbol) outputs.set(symbol, fact); else fact.incomplete = true;
              } else destructure(parent.name, fact);
            } else if (ts.isPropertyAccessExpression(parent) && parent.expression === value) fact.used.add(propertyChain(parent));
            else if (!ts.isExpressionStatement(parent)) fact.incomplete = true;
          }
        } else if (!options.length && ts.isPropertyAccessExpression(target) && target.name.text === 'fetch') report(node, 'Endpoint is not bound to a known local contract.');
      } else if (ts.isIdentifier(target) && target.text === 'fetch') report(node, 'Endpoint is not bound to a known local contract.');
    }
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      const fact = symbol && outputs.get(symbol);
      const parent = node.parent;
      if (fact && !(ts.isVariableDeclaration(parent) && parent.name === node)) {
        if (ts.isPropertyAccessExpression(parent) && parent.expression === node) fact.used.add(propertyChain(parent));
        else if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isObjectBindingPattern(parent.name)) destructure(parent.name, fact);
        else fact.incomplete = true;
      }
      if (bindings(node).length && !(ts.isImportSpecifier(parent) || ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node && ts.isCallExpression(parent.parent) && parent.parent.expression === parent))) report(node, 'Mapped client escapes direct analysis; wrapper or dynamic use needs review.');
    }
    ts.forEachChild(node, inspect);
  };
  ts.forEachChild(source, inspect);
  return { declared, facts, findings };
}

function propertyChain(node: ts.PropertyAccessExpression) {
  const parts = [node.name.text];
  for (let current = node; ts.isPropertyAccessExpression(current.parent) && current.parent.expression === current; current = current.parent) parts.push(current.parent.name.text);
  return parts.join('.');
}

const factKey = (fact: Fact) => JSON.stringify([fact.ref, fact.target, fact.type, fact.operation]);
const equalSet = (left: Iterable<string>, right: Iterable<string>) => JSON.stringify([...new Set(left)].sort()) === JSON.stringify([...new Set(right)].sort());

export async function audit(root: string, config: RepoConfig, options: { base: string; head?: string; worktree?: boolean; bindings?: string }) {
  if (Boolean(options.head) === Boolean(options.worktree)) throw new Error('Choose exactly one of --head or --worktree');
  const top = await realpath((await git(root, ['rev-parse', '--show-toplevel'])).trim());
  const prefix = relative(top, root).replaceAll('\\', '/');
  if (isAbsolute(prefix) || prefix.startsWith('..')) throw new Error('Audit root is outside the Git worktree');
  const base = await revision(top, options.base);
  const head = options.head ? await revision(top, options.head) : (await git(top, ['rev-parse', 'HEAD'])).trim();
  const paths = (text: string) => text.split('\0').filter(Boolean).filter(path => !prefix || path.startsWith(`${prefix}/`)).map(path => prefix ? path.slice(prefix.length + 1) : path);
  const scope = prefix || '.';
  const diff = options.worktree ? [base] : [base, head];
  const changed = new Set(paths(await git(top, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '--no-renames', '-z', ...diff, '--', scope])));
  const beforeFiles = paths(await git(top, ['ls-tree', '-r', '--name-only', '-z', base, '--', scope]));
  const committed = new Set(paths(await git(top, ['ls-tree', '-r', '--name-only', '-z', head, '--', scope])));
  let afterFiles = committed;
  if (options.worktree) {
    const untracked = paths(await git(top, ['ls-files', '--others', '--exclude-standard', '-z', '--', scope]));
    for (const path of untracked) changed.add(path);
    afterFiles = new Set([...committed, ...paths(await git(top, ['ls-files', '-z', '--', scope])), ...untracked]);
  }
  const fullPath = (path: string) => prefix ? `${prefix}/${path}` : path;
  const at = (commit: string, files: Set<string>) => async (path: string) => {
    if (!files.has(path)) return undefined;
    const entry = await git(top, ['ls-tree', commit, '--', fullPath(path)], 4096);
    if (!/^100(?:644|755) blob /.test(entry)) throw new Error(`Unsupported Git object at ${path}`);
    return git(top, ['cat-file', 'blob', `${commit}:${fullPath(path)}`], 2 * 1024 * 1024);
  };
  const local = async (path: string) => {
    if (!afterFiles.has(path)) return undefined;
    const file = resolve(root, path);
    const details = await lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!details) return undefined;
    if (!details.isFile() || details.isSymbolicLink() || await realpath(file) !== file || details.size > 2 * 1024 * 1024) throw new Error(`Unsafe or oversized audit input: ${path}`);
    return readArtifactFile(file, 'JSON');
  };
  const beforeRead = at(base, new Set(beforeFiles));
  const afterRead = options.worktree ? local : at(head, afterFiles);
  const mapPath = options.bindings ?? 'arch.bindings.json';
  const map = await mapping(afterRead, mapPath);
  const oldMap = beforeFiles.includes(mapPath) ? await mapping(beforeRead, mapPath) : map;
  const matches = (path: string) => !skipped.test(path) && safePath(path) && config.include.some(pattern => posix.matchesGlob(path, pattern)) && !(config.exclude ?? []).some(pattern => posix.matchesGlob(path, pattern));
  const load = async (files: Iterable<string>, read: typeof afterRead, bindings: Mapping) => {
    const selected = [...files].filter(path => matches(path) && script.test(path)).sort();
    if (selected.length > 10000) throw new Error('Audit source scan exceeds 10000 files');
    const loaded = new Map<string, string>();
    let bytes = 0;
    for (const path of selected) {
      const text = await read(path);
      if (text === undefined) continue;
      bytes += Buffer.byteLength(text);
      if (bytes > 32 * 1024 * 1024) throw new Error('Audit source slice exceeds 32 MiB; narrow the configured application scope');
      loaded.set(path, text);
    }
    const compiler: ts.CompilerOptions = { noEmit: true, noLib: true, noResolve: true, types: [], allowJs: true, jsx: ts.JsxEmit.Preserve };
    const host = ts.createCompilerHost(compiler);
    host.getSourceFile = path => loaded.has(path) ? ts.createSourceFile(path, loaded.get(path)!, ts.ScriptTarget.Latest, true) : undefined;
    host.fileExists = path => loaded.has(path);
    host.readFile = path => loaded.get(path);
    const program = ts.createProgram([...loaded.keys()], compiler, host);
    const checker = program.getTypeChecker();
    for (const binding of bindings.bindings) {
      const module = program.getSourceFile(binding.module);
      const symbol = module && checker.getSymbolAtLocation(module);
      const exported = symbol && checker.getExportsOfModule(symbol).find(entry => entry.name === binding.export);
      const declaration = exported?.valueDeclaration;
      if (!declaration || !checker.getTypeOfSymbolAtLocation(exported!, declaration).getProperty(binding.member)) throw new Error(`Binding has no verifiable local export/member: ${binding.module}`);
    }
    const groups = program.getSourceFiles().map(source => scan({ path: source.fileName, text: source.text }, config, bindings, checker, source));
    return { groups, loaded };
  };
  const before = await load(beforeFiles, beforeRead, oldMap);
  const after = await load(afterFiles, afterRead, map);
  const declarations = new Map(after.groups.flatMap(group => group.declared).map(entity => [identity(entity), entity]));
  const aggregate = (entries: Fact[]) => {
    const result = new Map<string, Fact>();
    for (const entry of entries) {
      const key = factKey(entry);
      const current = result.get(key);
      if (current) { entry.used.forEach(field => current.used.add(field)); current.incomplete ||= entry.incomplete; if (entry.selected) current.selected = [...new Set([...(current.selected ?? []), ...entry.selected])]; }
      else result.set(key, { ...entry, used: new Set(entry.used) });
    }
    return result;
  };
  const previous = aggregate(before.groups.flatMap(group => group.facts));
  const current = aggregate(after.groups.flatMap(group => group.facts));
  const findings = after.groups.flatMap(group => group.findings).filter(entry => changed.has(entry.path) || changed.has(mapPath));
  const edits: Edit[] = [];
  const add = (fact: Fact, status: Finding['status'], kind: string, reason: string, field?: string) => findings.push({ status, kind, ref: fact.ref, target: fact.target, operation: fact.operation, ...(field ? { direction: 'response', field } : {}), path: fact.path, line: fact.line, reason, action: status === 'matched' ? 'No change' : 'Verify this declaration against the local call site' });
  for (const path of changed) if (matches(path) && !script.test(path)) findings.push({ status: 'unsupported', kind: 'language', path, reason: 'No source adapter for this path', action: 'Review the native configuration or sidecar' });
  for (const [key, fact] of current) {
    const old = previous.get(key);
    if (!changed.has(fact.path) && !changed.has(mapPath) && old && old.path === fact.path && equalSet(old.used, fact.used) && equalSet(old.selected ?? [], fact.selected ?? []) && old.incomplete === fact.incomplete) continue;
    const declaration = declarations.get(fact.ref);
    const edge = declaration?.spec.architecture.interactions?.find(edge => edge.target === fact.target && edge.type === fact.type);
    const operation = edge?.operations?.find(operation => operation.name === fact.operation);
    if (!edge || (fact.type === 'calls' && !operation)) add(fact, 'stale', !edge ? 'missing-relation' : 'missing-operation', 'Mapped code fact has no matching declaration.');
    else add(fact, 'matched', 'relation', 'Mapped code fact has a matching declaration.');
    if (fact.incomplete) add(fact, 'needs-review', 'incomplete-response', 'Message escapes direct field analysis or selection is not literal.');
    const managed = declaration && map.managed?.includes(fact.ref) && !fact.incomplete;
    const location = declaration?.spec.architecture.source;
    const textAt = location && after.loaded.get(location.path);
    if (managed && location && textAt && (!edge || (fact.type === 'calls' && !operation))) {
      const lines = textAt.split(/\r?\n/);
      const start = location.line - 2;
      const end = lines.findIndex((entry, index) => index > start && /^\s*\*\/\s*$/.test(entry));
      const block = end > start && /^\s*\/\*\*\s*$/.test(lines[start] ?? '') && lines.slice(start + 1, end).every(entry => /^\s*\*\s@arch\s/.test(entry));
      const existing = edge?.source?.line;
      const blockEnd = block ? end : -1;
      const boundary = existing ? lines.findIndex((entry, index) => index >= existing && index <= blockEnd && !/^\s*\*\s+@arch (?:operation|request|response)\b/.test(entry)) : blockEnd;
      const prefix = lines[location.line - 1]?.match(/^(\s*\*\s+)@arch/)?.[1];
      if (block && prefix && boundary >= 0 && (!edge || edge.source?.path === location.path)) {
        const tags = [...(!edge ? [`${fact.type} ${fact.target}`] : []), ...(fact.operation ? [`operation ${fact.operation}`] : [])];
        if (fact.type === 'calls' && fact.responseType && (fact.used.size || fact.selected?.length)) {
          tags.push(`response ${JSON.stringify({ type: fact.responseType, ...(fact.selected?.length ? { selectedFields: fact.selected } : {}), ...(fact.used.size ? { usedFields: [...fact.used].sort() } : {}) })}`);
        }
        const existingEdit = edits.find(edit => edit.path === location.path && edit.line === boundary + 1);
        const inserted = tags.map(tag => `${prefix}@arch ${tag}`).join('\n');
        if (existingEdit && existingEdit.after.endsWith(`\n${lines[boundary]}`)) existingEdit.after = `${existingEdit.after.slice(0, -(lines[boundary].length + 1))}\n${inserted}\n${lines[boundary]}`;
        else edits.push({ path: location.path, line: boundary + 1, before: lines[boundary], after: `${inserted}\n${lines[boundary]}`, digest: checksum(textAt) });
      }
    }
    if (fact.type !== 'calls') continue;
    const response = operation?.response;
    const used = response?.usedFields ?? [];
    const wanted = [...new Set([...used.filter(field => !old?.used.has(field) || fact.used.has(field) || fact.incomplete), ...fact.used])].sort();
    for (const field of fact.used) if (!used.includes(field)) add(fact, 'stale', 'missing-used-field', 'Mapped response field is read by this module.', field);
    if (!fact.incomplete) for (const field of used) if (old?.used.has(field) && !fact.used.has(field)) add(fact, 'stale', 'removed-used-field', 'Previously observed source read is absent throughout the module.', field);
    const selectionChanged = fact.selected && !equalSet(fact.selected, response?.selectedFields ?? []);
    if (selectionChanged) add(fact, 'stale', 'selected-fields', 'Literal response selection differs from the declaration.');
    if (!managed || !declaration || (!fact.responseType && !response)) continue;
    const path = declaration.spec.architecture.source.path;
    const text = after.loaded.get(path);
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    const operationLine = operation?.source?.line;
    if (!operationLine || path !== operation?.source?.path) continue;
    let responseLine = operationLine + 1;
    while (/^\s*(?:\*|\/\/)\s+@arch request\s/.test(lines[responseLine - 1] ?? '')) responseLine++;
    const existing = lines[responseLine - 1];
    const tag = /^(\s*(?:\*|\/\/)\s+@arch response\s+)(\{.*\})\s*$/.exec(existing ?? '');
    if (!tag || !response || (equalSet(used, wanted) && !selectionChanged)) continue;
    const updated = { ...response, ...(fact.selected?.length ? { selectedFields: fact.selected } : {}) };
    if (wanted.length) updated.usedFields = wanted; else delete updated.usedFields;
    edits.push({ path, line: responseLine, before: existing, after: `${tag[1]}${JSON.stringify(updated)}`, digest: checksum(text) });
  }
  for (const [key, fact] of previous) if (!current.has(key)) {
    const entity = declarations.get(fact.ref);
    if (entity?.spec.architecture.interactions?.some(edge => edge.target === fact.target && edge.type === fact.type && (!fact.operation || !edge.operations?.length || edge.operations.some(operation => operation.name === fact.operation)))) add(fact, 'needs-review', 'possibly-removed-dependency', 'No remaining mapped call site; preserve manual detail until removal is justified.');
    else if (!entity) add(fact, 'needs-review', 'module-removed', 'Previously mapped business module is no longer declared. Check incoming references.');
  }
  findings.sort((left, right) => left.path.localeCompare(right.path, 'en') || (left.line ?? 0) - (right.line ?? 0) || JSON.stringify(left).localeCompare(JSON.stringify(right), 'en'));
  return { report: { version: '1', base, head, worktree: Boolean(options.worktree), coverage: { files: after.loaded.size, changed: changed.size, bindings: map.bindings.length }, findings }, edits };
}