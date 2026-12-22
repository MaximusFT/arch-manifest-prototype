import ts from 'typescript';
import { Ajv } from 'ajv';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, posix, resolve, relative, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { identity } from './projection.ts';
import { extractFile, type SourceInput } from './extract.ts';
import { readArtifactFile, canonicalLines } from './files.ts';
import type { RepoConfig } from './catalog.ts';
import { parseConfigYaml, encodeCatalogYaml } from './yaml.ts';
import { extractCatalog } from './extract.ts';
import { bindingKey, contradictsResponse, discoveryPaths, planBindings, type Binding, type Mapping } from './bindings.ts';
import { scriptPattern as script, sourceSupport } from './source-support.ts';

const execute = promisify(execFile);
const sha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const skipped = /(?:^|\/)(?:\.git|node_modules|dist|coverage|vendor|\.local|\.demo)(?:\/|$)/;
const sourcePath = /^(?:[\w.-]+\/)*[\w.-]+$/;
const safePath = (path: string) => sourcePath.test(path) && !path.split('/').some(segment => segment === '.' || segment === '..');
type Fact = { ref: string; target: string; type: Binding['type']; operation?: string; responseType?: string; path: string; line: number; used: Set<string>; selected?: string[]; incomplete: boolean; issue?: { path: string; line: number }; binding: string };
type Finding = { status: 'matched' | 'stale' | 'needs-review' | 'unsupported'; kind: string; path: string; line?: number; ref?: string; target?: string; operation?: string; direction?: 'response'; field?: string; reason: string; action: string };
type Edit = { path: string; line: number; before: string; after: string; digest: string; count?: number };
const object = (properties: Record<string, object>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });
const label = { type: 'string', minLength: 1, maxLength: 200 };
const validate = new Ajv().compile<Mapping>(object({ version: { const: '1' }, managed: { type: 'array', maxItems: 1000, uniqueItems: true, items: { type: 'string', pattern: '^component:[a-z0-9._-]+/[a-z0-9._-]+$' } }, bindings: { type: 'array', maxItems: 1000, items: object({
  module: label, export: label, member: label, ref: label, type: { enum: ['calls', 'reads', 'writes'] }, operation: label, responseType: label, selectArgument: { type: 'integer', minimum: 0, maximum: 10 },
  origin: object({ contract: label, pointer: { type: 'string', pattern: '^/paths/', maxLength: 4096 }, operationSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } }, ['contract', 'pointer', 'operationSha256']),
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
      (entry.origin && (!safePath(entry.origin.contract) || skipped.test(entry.origin.contract))) ||
      (entry.type === 'calls' ? !entry.operation || /\s/.test(entry.operation) : entry.operation || entry.responseType || entry.selectArgument !== undefined || entry.origin)) throw new Error('Invalid or duplicate audit binding');
    keys.add(key);
  }
  return value;
}

function scan(input: SourceInput, config: RepoConfig, map: Mapping, checker: ts.TypeChecker, source: ts.SourceFile, candidates: (name: string, importer: string) => string[], sourceFile: (path: string) => ts.SourceFile | undefined) {
  const declared = extractFile(input, config).filter(entity => entity.kind === 'Component');
  const facts: Fact[] = [];
  const findings: Finding[] = [];
  type ResponseValue = { fact: Fact; path: string; computed?: boolean };
  const outputs = new Map<ts.Symbol, ResponseValue>();
  const line = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const owners = new Map<ts.Statement, (typeof declared)[number]>();
  for (const entity of declared) {
    const position = source.getPositionOfLineAndCharacter(entity.spec.architecture.source.line - 1, 0);
    const first = source.statements.findIndex(statement => statement.getFullStart() <= position && statement.getStart(source) >= position);
    if (first < 0) continue;
    const following = source.statements.slice(first);
    const statement = following.find(candidate => !ts.isImportDeclaration(candidate));
    if (!statement || (ts.isImportDeclaration(following[0]) && (first !== 0 || declared.length !== 1))) continue;
    if (ts.isVariableStatement(statement) && (statement.declarationList.declarations.length !== 1 || !ts.isIdentifier(statement.declarationList.declarations[0].name))) continue;
    const contents = source.text.slice(following[0].getFullStart(), statement.getStart(source));
    if (contents.match(/@arch component\s/g)?.length !== 1) continue;
    if (!owners.has(statement)) owners.set(statement, entity);
    else owners.delete(statement);
  }
  const owner = (node: ts.Node) => {
    let enclosing = node;
    while (enclosing.parent && enclosing.parent !== source) enclosing = enclosing.parent;
    return owners.get(enclosing as ts.Statement);
  };
  const report = (node: ts.Node, reason: string) => findings.push({ status: 'needs-review', kind: 'unmapped-code', path: input.path, line: line(node), ref: owner(node) && identity(owner(node)!), reason, action: 'Review the code and confirm a local binding or leave it unclassified.' });
  const bindings = (node: ts.Expression): Binding[] => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const namespace = checker.getSymbolAtLocation(node.expression)?.declarations?.find(ts.isNamespaceImport);
      const statement = namespace?.parent.parent;
      return statement ? imported(statement, node.name.text) : [];
    }
    if (!ts.isIdentifier(node)) return [];
    const symbol = checker.getSymbolAtLocation(node);
    const declaration = symbol?.declarations?.find(ts.isImportSpecifier);
    if (declaration) return imported(declaration.parent.parent.parent, declaration.propertyName?.text ?? declaration.name.text);
    const defaultImport = symbol?.declarations?.find(ts.isImportClause);
    return defaultImport?.name ? imported(defaultImport.parent, 'default') : [];
  };
  const imported = (importNode: ts.Node, exported?: string) => {
    if (!ts.isImportDeclaration(importNode) || !ts.isStringLiteral(importNode.moduleSpecifier)) return [];
    return moduleBindings(checker.getSymbolAtLocation(importNode.moduleSpecifier), exported);
  };
  const moduleBindings = (target: ts.Symbol | undefined, exported?: string) => {
    if (!target) return [];
    const module = target.declarations?.[0]?.getSourceFile().fileName;
    const exports = checker.getExportsOfModule(target).filter(entry => !exported || entry.name === exported);
    return map.bindings.filter(entry => exports.some(symbol => {
      if (entry.module === module && entry.export === symbol.name) return true;
      if (!(symbol.flags & ts.SymbolFlags.Alias)) return false;
      const original = checker.getAliasedSymbol(symbol);
      return entry.module === original.valueDeclaration?.getSourceFile().fileName && entry.export === original.name;
    }));
  };
  const staticPath = (node: ts.Expression, depth = 0): string | undefined => {
    if (depth > 16) return undefined;
    if (ts.isStringLiteralLike(node)) return node.text.length <= 512 ? node.text : undefined;
    if (ts.isParenthesizedExpression(node)) return staticPath(node.expression, depth + 1);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = staticPath(node.left, depth + 1);
      const right = staticPath(node.right, depth + 1);
      if (left !== undefined && right !== undefined && left.length + right.length <= 512) return left + right;
    }
    if (ts.isTemplateExpression(node)) {
      let path = node.head.text;
      for (const span of node.templateSpans) {
        const value = staticPath(span.expression, depth + 1);
        if (value === undefined || path.length + value.length + span.literal.text.length > 512) return undefined;
        path += value + span.literal.text;
      }
      return path;
    }
    if (ts.isIdentifier(node)) {
      const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (declaration?.getSourceFile() === source && ts.isVariableDeclaration(declaration) && declaration.initializer && (declaration.parent.flags & ts.NodeFlags.Const)) return staticPath(declaration.initializer, depth + 1);
    }
    return undefined;
  };
  const knownModule = (argument: ts.Expression): boolean => {
    const name = staticPath(argument);
    if (name !== undefined) {
      const paths = candidates(name, input.path);
      return moduleBindings(checker.getSymbolAtLocation(argument)).length > 0 || map.bindings.some(entry => paths.includes(entry.module)) || paths.some(path => {
        const file = sourceFile(path);
        return file && moduleBindings(checker.getSymbolAtLocation(file)).length > 0;
      });
    }
    const partial = ts.isTemplateExpression(argument) ? argument.head.text : ts.isBinaryExpression(argument) && argument.operatorToken.kind === ts.SyntaxKind.PlusToken ? staticPath(argument.left) : undefined;
    if (partial?.startsWith('.') && partial.endsWith('/') && partial !== './' && partial !== '../') {
      const prefix = posix.normalize(posix.join(posix.dirname(input.path), partial));
      return map.bindings.some(entry => entry.module.startsWith(prefix));
    }
    return false;
  };
  const outer = (node: ts.Node) => {
    while (node.parent && (ts.isParenthesizedExpression(node.parent) || ts.isNonNullExpression(node.parent) || ts.isAwaitExpression(node.parent))) node = node.parent;
    return node;
  };
  const variants = (receiver: ts.Type) => {
    const type = receiver.getNonNullableType();
    return type.isUnion() ? type.types : [type];
  };
  const strings = (types: ts.Type[]) => types.every(type => Boolean(type.flags & ts.TypeFlags.StringLike));
  const arrays = (types: ts.Type[]) => types.every(type => checker.isArrayType(type) || checker.isTupleType(type));
  const opaque = (type: ts.Type) => Boolean(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never));
  const incomplete = (result: ResponseValue, node: ts.Node) => {
    result.fact.incomplete = true;
    result.fact.issue ??= { path: input.path, line: line(node) };
  };
  const finish = (result: ResponseValue) => {
    if (result.path) result.fact.used.add(result.path);
    else result.fact.incomplete = true;
  };
  const resolveField = (result: ResponseValue, types: ts.Type[], field: string, site: ts.Node) => {
    if (result.computed) return { result, types };
    const properties = types.map(type => opaque(type) ? undefined : checker.getPropertyOfType(type, field));
    if (properties.some(property => !property)) return undefined;
    const derived = field === 'length' && (strings(types) || arrays(types));
    if (field === 'length' && !derived && types.some(type => strings([type]) || arrays([type]))) return undefined;
    return {
      result: derived ? { ...result, computed: true } : { ...result, path: result.path ? `${result.path}.${field}` : field },
      types: properties.flatMap(property => variants(checker.getTypeOfSymbolAtLocation(property!, site))),
    };
  };
  const bind = (name: ts.BindingName, result: ResponseValue, types: ts.Type[]) => {
    if (ts.isIdentifier(name)) {
      const symbol = checker.getSymbolAtLocation(name);
      if (symbol) outputs.set(symbol, result); else incomplete(result, name);
    } else if (ts.isObjectBindingPattern(name)) {
      for (const entry of name.elements) {
        const key = entry.propertyName ?? entry.name;
        const field = !entry.dotDotDotToken && !entry.initializer && (ts.isIdentifier(key) || ts.isStringLiteral(key)) ? resolveField(result, types, key.text, entry) : undefined;
        if (field) bind(entry.name, field.result, field.types); else incomplete(result, entry);
      }
    } else incomplete(result, name);
  };
  const inspectResult = (node: ts.Node, result: ResponseValue, depth = 0): void => {
    if (depth > 100) { incomplete(result, node); return; }
    const value = outer(node);
    const parent = value.parent;
    const types = variants(checker.getTypeAtLocation(value));
    if (ts.isVariableDeclaration(parent) && parent.initializer === value) {
      if ((parent.parent.flags & ts.NodeFlags.Const) && !parent.type && !types.some(opaque)) bind(parent.name, result, types);
      else incomplete(result, parent);
    } else if (ts.isPropertyAccessExpression(parent) && parent.expression === value) {
      const member = outer(parent);
      const call = member.parent;
      const field = parent.name.text;
      if (ts.isCallExpression(call) && call.expression === member) {
        if (result.path && strings(types) && ['trim', 'toUpperCase', 'toLowerCase', 'trimStart', 'trimEnd'].includes(field)) finish(result);
        else if (result.path && arrays(types) && field === 'map' && call.arguments.length === 1) {
          const callback = call.arguments[0];
          if (ts.isArrowFunction(callback) && callback.parameters.length === 1 && !ts.isBlock(callback.body) && !callback.parameters[0].initializer && !callback.parameters[0].dotDotDotToken) {
            const parameter = callback.parameters[0];
            bind(parameter.name, { ...result, path: `${result.path}[]` }, variants(checker.getTypeAtLocation(parameter)));
          } else incomplete(result, call);
        } else incomplete(result, call);
      } else {
        const resolved = resolveField(result, types, field, parent);
        if (resolved) inspectResult(parent, resolved.result, depth + 1); else incomplete(result, parent);
      }
    } else if (ts.isAsExpression(parent) || ts.isTypeAssertionExpression(parent) || (ts.isElementAccessExpression(parent) && parent.expression === value)) incomplete(result, parent);
    else if (result.path && !types.some(opaque) && (result.computed || !ts.isCallExpression(parent) || types.every(type => !(type.flags & ts.TypeFlags.Object)))) finish(result);
    else if (!ts.isExpressionStatement(parent)) incomplete(result, node);
  };
  const inspect = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && !checker.getSymbolAtLocation(node.moduleSpecifier)) {
      if (knownModule(node.moduleSpecifier)) report(node, 'Mapped import is absent or ambiguous within the analyzed source slice.');
    }
    if (ts.isCallExpression(node)) {
      const target = node.expression;
      if (target.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && knownModule(node.arguments[0])) report(node, 'Dynamic import reaches a known client boundary; verify the consumer and fields before writing.');
      if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
        const options = bindings(target.expression);
        const member = ts.isPropertyAccessExpression(target) ? target.name.text : ts.isStringLiteral(target.argumentExpression) ? target.argumentExpression.text : undefined;
        const binding = options.find(entry => entry.member === member);
        const entity = owner(node);
        if (options.length && (!binding || !entity)) report(node, !entity ? 'Which component owns this call? No annotated AST declaration covers it.' : 'Unknown member on a mapped client.');
        if (binding && entity) {
          const selection = binding.selectArgument === undefined ? undefined : node.arguments[binding.selectArgument];
          const strings = selection && ts.isArrayLiteralExpression(selection) ? selection.elements.filter(ts.isStringLiteral) : undefined;
          const selected = selection && ts.isArrayLiteralExpression(selection) && strings?.length === selection.elements.length ? strings.map(item => item.text) : undefined;
          const fact: Fact = { ref: identity(entity), target: binding.ref, type: binding.type, operation: binding.operation, responseType: binding.responseType, path: input.path, line: line(node), used: new Set(), selected, incomplete: Boolean(binding.selectArgument !== undefined && !selected), binding: bindingKey(binding) };
          facts.push(fact);
          if (binding.type === 'calls') inspectResult(node, { fact, path: '' });
        } else if (!options.length && ts.isPropertyAccessExpression(target) && target.name.text === 'fetch') report(node, 'Endpoint is not bound to a known local contract.');
      } else if (ts.isIdentifier(target) && target.text === 'fetch') report(node, 'Endpoint is not bound to a known local contract.');
      else if (ts.isIdentifier(target) && target.text === 'require' && !checker.getSymbolAtLocation(target)?.valueDeclaration && node.arguments.length === 1 && knownModule(node.arguments[0])) {
        report(node, 'CommonJS import of a mapped client is not analyzed.');
      }
    }
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      const result = symbol && outputs.get(symbol);
      const parent = node.parent;
      if (result && !((ts.isVariableDeclaration(parent) || ts.isBindingElement(parent) || ts.isParameter(parent)) && parent.name === node)) inspectResult(node, result);
    }
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      const parent = node.parent;
      if (bindings(node).length && !(ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node && ts.isCallExpression(parent.parent) && parent.parent.expression === parent))) report(node, 'Mapped client escapes direct analysis; wrapper or dynamic use needs review.');
      if (ts.isIdentifier(node)) {
        const namespace = checker.getSymbolAtLocation(node)?.declarations?.find(ts.isNamespaceImport);
        if (namespace && imported(namespace.parent.parent).length && !(ts.isNamespaceImport(parent) || (ts.isPropertyAccessExpression(parent) && parent.expression === node && bindings(parent).length))) report(node, 'Mapped namespace escapes direct analysis or uses a dynamic export.');
      }
    }
    ts.forEachChild(node, inspect);
  };
  ts.forEachChild(source, inspect);
  return { declared, facts, findings };
}

const factKey = (fact: Fact) => JSON.stringify([fact.ref, fact.target, fact.type, fact.operation]);
const equalSet = (left: Iterable<string>, right: Iterable<string>) => JSON.stringify([...new Set(left)].sort()) === JSON.stringify([...new Set(right)].sort());

export async function audit(root: string, _config: RepoConfig | undefined, options: { base: string; head?: string; worktree?: boolean; bindings?: string; config?: string; baseApp?: string; baseConfig?: string; verifyCatalog?: boolean; overrides?: ReadonlyMap<string, string> }) {
  if (Boolean(options.head) === Boolean(options.worktree)) throw new Error('Choose exactly one of --head or --worktree');
  const top = await realpath((await git(root, ['rev-parse', '--show-toplevel'])).trim());
  const prefix = relative(top, root).replaceAll('\\', '/');
  if (isAbsolute(prefix) || prefix.startsWith('..')) throw new Error('Audit root is outside the Git worktree');
  if (options.baseApp !== undefined && options.baseApp !== '.' && (!safePath(options.baseApp) || skipped.test(options.baseApp))) throw new Error('Expected a safe Git-relative --base-app');
  const basePrefix = options.baseApp === '.' ? '' : options.baseApp ?? prefix;
  const base = await revision(top, options.base);
  const head = options.head ? await revision(top, options.head) : (await git(top, ['rev-parse', 'HEAD'])).trim();
  const paths = (text: string, location = prefix) => text.split('\0').filter(Boolean).filter(path => !location || path.startsWith(`${location}/`)).map(path => location ? path.slice(location.length + 1) : path);
  const scope = prefix || '.';
  const diff = options.worktree ? [base] : [base, head];
  const changed = new Set(paths(await git(top, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '--no-renames', '-z', ...diff, '--', scope])));
  const beforeFiles = paths(await git(top, ['ls-tree', '-r', '--name-only', '-z', base, '--', basePrefix || '.']), basePrefix);
  const committed = new Set(paths(await git(top, ['ls-tree', '-r', '--name-only', '-z', head, '--', scope])));
  let afterFiles = committed;
  if (options.worktree) {
    const untracked = paths(await git(top, ['ls-files', '--others', '--exclude-standard', '-z', '--', scope]));
    for (const path of untracked) changed.add(path);
    afterFiles = new Set([...committed, ...paths(await git(top, ['ls-files', '-z', '--', scope])), ...untracked]);
  }
  const at = (commit: string, files: Set<string>, location = prefix) => async (path: string) => {
    if (!files.has(path)) return undefined;
    const fullPath = location ? `${location}/${path}` : path;
    const entry = await git(top, ['ls-tree', commit, '--', fullPath], 4096);
    if (!/^100(?:644|755) blob /.test(entry)) throw new Error(`Unsupported Git object at ${path}`);
    return git(top, ['cat-file', 'blob', `${commit}:${fullPath}`], 2 * 1024 * 1024);
  };
  const local = async (path: string) => {
    if (!afterFiles.has(path)) return undefined;
    const file = resolve(root, path);
    const details = await lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!details) return undefined;
    if (!details.isFile() || details.isSymbolicLink() || await realpath(file) !== file || details.size > 2 * 1024 * 1024) throw new Error(`Unsafe or oversized audit input: ${path}`);
    return readArtifactFile(file, 'JSON');
  };
  const beforeRead = at(base, new Set(beforeFiles), basePrefix);
  const observed = new Map<string, string | undefined>();
  if (options.overrides && !options.worktree) throw new Error('Virtual maintenance inputs require a worktree');
  const readCurrent = options.worktree ? async (path: string) => options.overrides?.get(path) ?? local(path) : at(head, afterFiles);
  const afterRead = async (path: string) => {
    const text = await readCurrent(path);
    if (observed.has(path) && observed.get(path) !== text) throw new Error(`Audit input changed while reading: ${path}`);
    observed.set(path, text);
    return text;
  };
  const configPath = options.config ?? 'arch.config.yaml';
  const baseConfigPath = options.baseConfig ?? configPath;
  if ([configPath, baseConfigPath].some(path => !safePath(path) || skipped.test(path) || !/\.ya?ml$/.test(path))) throw new Error('Expected a relative YAML audit config');
  const settings = async (read: typeof afterRead, side: string, file: string) => {
    const text = await read(file);
    if (text === undefined) return undefined;
    return parseConfigYaml(text, file, async (path, output) => {
      if (!safePath(path) || skipped.test(path) || [file, output].includes(path)) throw new Error(`${side}: unsafe API definition path`);
      const definition = await read(path);
      if (definition === undefined) throw new Error(`${side}: API definition missing: ${path}`);
      return definition;
    });
  };
  const previousConfig = await settings(beforeRead, 'base', baseConfigPath);
  const config = await settings(afterRead, options.worktree ? 'worktree' : 'head', configPath);
  if (!config) throw new Error(`Audit config is absent from ${options.worktree ? 'worktree' : 'head'}: ${configPath}`);
  const mapPath = options.bindings ?? 'arch.bindings.json';
  if (!safePath(mapPath) || !mapPath.endsWith('.json') || skipped.test(mapPath)) throw new Error('Bindings must be a relative JSON file inside the repository');
  const mapBefore = await afterRead(mapPath);
  const headHasMap = mapBefore !== undefined;
  const storedMap = headHasMap ? await mapping(afterRead, mapPath) : { version: '1' as const, bindings: [] };
  const matches = (path: string, settings: RepoConfig) => !skipped.test(path) && safePath(path) && settings.include.some(pattern => posix.matchesGlob(path, pattern)) && !(settings.exclude ?? []).some(pattern => posix.matchesGlob(path, pattern));
  const discoveryFiles = (files: Iterable<string>, settings?: RepoConfig) => settings ? [...files].filter(path => !script.test(path) || matches(path, settings)).sort() : [];
  const bindingPlan = await planBindings(afterRead, storedMap, discoveryFiles(afterFiles, config));
  const map = bindingPlan.proposed;
  const oldMap = beforeFiles.includes(mapPath) ? await mapping(beforeRead, mapPath) : { version: '1' as const, bindings: [] };
  const oldPlan = await planBindings(beforeRead, oldMap, discoveryFiles(beforeFiles, previousConfig));
  const load = async (files: Iterable<string>, read: typeof afterRead, bindings: Mapping, settings: RepoConfig | undefined) => {
    const selected = settings ? [...files].filter(path => matches(path, settings) && script.test(path)).sort() : [];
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
    const tsconfig = settings && await read('tsconfig.json');
    const parsed: unknown = tsconfig ? ts.parseConfigFileTextToJson('tsconfig.json', tsconfig).config?.compilerOptions?.paths : undefined;
    const aliases = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.entries(parsed).filter(([, values]) => Array.isArray(values) && values.every(value => typeof value === 'string')) as [string, string[]][] : [];
    const extensions = ['.ts', '.js', '.tsx', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];
    const candidates = (name: string, importer: string) => {
      const paths = name.startsWith('.') ? [posix.join(posix.dirname(importer), name)] : aliases.flatMap(([pattern, targets]) => {
        const [prefix, suffix, extra] = pattern.split('*');
        if (extra !== undefined || (suffix === undefined ? name !== prefix : !name.startsWith(prefix) || !name.endsWith(suffix))) return [];
        const wildcard = suffix === undefined ? '' : name.slice(prefix.length, name.length - suffix.length);
        return targets.map(target => target.replace('*', wildcard));
      });
      return [...new Set(paths.map(path => posix.normalize(path)).filter(path => safePath(path) && !skipped.test(path)).flatMap(path => [path, ...extensions.flatMap(extension => [path.replace(/\.[cm]?js$/, '') + extension, `${path}/index${extension}`])]))];
    };
    const compiler: ts.CompilerOptions = { noEmit: true, strictNullChecks: true, target: ts.ScriptTarget.ES2022, types: [], allowJs: true, jsx: ts.JsxEmit.Preserve };
    const host = ts.createCompilerHost(compiler);
    const library = dirname(ts.getDefaultLibFilePath(compiler));
    const readCompilerFile = (path: string) => loaded.get(path) ?? (dirname(path) === library && /^lib\.[\w.-]+\.d\.ts$/.test(posix.basename(path.replaceAll('\\', '/'))) ? ts.sys.readFile(path) : undefined);
    host.getSourceFile = path => {
      const text = readCompilerFile(path);
      return text === undefined ? undefined : ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    };
    host.fileExists = path => readCompilerFile(path) !== undefined;
    host.readFile = readCompilerFile;
    host.resolveModuleNames = (names, containingFile) => names.map(name => {
      const importer = (isAbsolute(containingFile) ? relative(host.getCurrentDirectory(), containingFile) : containingFile).replaceAll('\\', '/');
      const resolved = candidates(name, importer).filter(path => loaded.has(path));
      return resolved.length === 1 ? { resolvedFileName: resolved[0] } : undefined;
    });
    const program = ts.createProgram([...loaded.keys()], compiler, host);
    const syntax = program.getSyntacticDiagnostics().find(error => error.file && loaded.has(error.file.fileName));
    if (syntax?.file && syntax.start !== undefined) {
      const location = syntax.file.getLineAndCharacterOfPosition(syntax.start);
      throw new Error(`${syntax.file.fileName}:${location.line + 1}: ${ts.flattenDiagnosticMessageText(syntax.messageText, ' ')}`);
    }
    const checker = program.getTypeChecker();
    const invalid: Binding[] = [];
    const valid = settings ? bindings.bindings.filter(binding => {
      const module = program.getSourceFile(binding.module);
      const symbol = module && checker.getSymbolAtLocation(module);
      let exported = symbol && checker.getExportsOfModule(symbol).find(entry => entry.name === binding.export);
      if (exported && (exported.flags & ts.SymbolFlags.Alias)) exported = checker.getAliasedSymbol(exported);
      const declaration = exported?.valueDeclaration;
      if (declaration && checker.getTypeOfSymbolAtLocation(exported!, declaration).getProperty(binding.member)) return true;
      invalid.push(binding);
      return false;
    }) : [];
    const groups = settings ? program.getSourceFiles().filter(source => loaded.has(source.fileName)).map(source => scan({ path: source.fileName, text: source.text }, settings, { ...bindings, bindings: valid }, checker, source, candidates, path => program.getSourceFile(path))) : [];
    return { groups, loaded, invalid };
  };
  const before = await load(beforeFiles, beforeRead, oldPlan.proposed, previousConfig);
  const after = await load(afterFiles, afterRead, map, config);
  const declarations = new Map(after.groups.flatMap(group => group.declared).map(entity => [identity(entity), entity]));
  const aggregate = (entries: Fact[]) => {
    const result = new Map<string, Fact>();
    for (const entry of entries) {
      const key = factKey(entry);
      const current = result.get(key);
      if (current) { entry.used.forEach(field => current.used.add(field)); current.incomplete ||= entry.incomplete; current.issue ??= entry.issue; if (entry.selected) current.selected = [...new Set([...(current.selected ?? []), ...entry.selected])]; }
      else result.set(key, { ...entry, used: new Set(entry.used) });
    }
    return result;
  };
  const previous = aggregate(before.groups.flatMap(group => group.facts));
  const current = aggregate(after.groups.flatMap(group => group.facts));
  const priorGaps = new Set(before.groups.flatMap(group => group.findings).map(entry => JSON.stringify(entry)));
  const findings = after.groups.flatMap(group => group.findings).filter(entry => changed.has(entry.path) || changed.has(mapPath) || !priorGaps.has(JSON.stringify(entry)));
  const previousRulesAtHead = discoveryPaths(discoveryFiles(afterFiles, previousConfig), oldPlan.scope);
  const currentPaths = new Set([...bindingPlan.paths.clients, ...bindingPlan.paths.contracts]);
  const skippedPaths = [...new Set([...previousRulesAtHead.clients, ...previousRulesAtHead.contracts])].filter(path => !currentPaths.has(path)).sort();
  const removedPaths = [...oldPlan.paths.clients, ...oldPlan.paths.contracts].filter(path => !afterFiles.has(path)).sort();
  const scopeReview = (kind: string, path: string, reason: string) => findings.push({ status: 'needs-review', kind, path, reason, action: 'Review the prior scope and obtain an explicit owner decision before accepting this baseline.' });
  if (previousConfig && oldPlan.scope.enabled) {
    const narrowed = (previous: string[], current: string[]) => previous.some(path => !current.some(other => path === other || path.startsWith(`${other}/`)));
    if (!bindingPlan.scope.enabled) scopeReview('discovery-disabled', 'arch.client-sources.json', 'This revision disables previously enabled client discovery; omitted paths have not been checked.');
    else if (narrowed(oldPlan.scope.clientDirectories, bindingPlan.scope.clientDirectories) || narrowed(oldPlan.scope.contractDirectories, bindingPlan.scope.contractDirectories)) scopeReview('discovery-scope-narrowed', 'arch.client-sources.json', 'Client or contract directories no longer cover the previous search area.');
    for (const path of skippedPaths) scopeReview('discovery-path-unchecked', path, 'The previous rules would inspect this current input, but current discovery excludes it. Its contents were not checked by discovery.');
  }
  const coverageKey = (entry: typeof oldPlan.entries[number]) => JSON.stringify([entry.key, entry.evidence?.contract, entry.evidence?.pointer, entry.binding?.ref, entry.binding?.operation]);
  const currentCoverage = new Set(bindingPlan.entries.filter(entry => entry.status === 'new' || entry.status === 'unchanged').map(coverageKey));
  if (oldPlan.configured && !bindingPlan.configured) findings.push({ status: 'needs-review', kind: 'discovery-registry-removed', path: 'arch.client-sources.json', reason: 'The current revision removed the versioned client registry and its decisions.', action: 'Confirm the removal before relying on default discovery.' });
  for (const entry of oldPlan.entries) if ((entry.status === 'new' || entry.status === 'unchanged') && entry.binding && !currentCoverage.has(coverageKey(entry))) {
    findings.push({ status: 'needs-review', kind: 'discovery-coverage-lost', path: entry.binding.module, line: entry.evidence?.line, target: entry.binding.ref, operation: entry.binding.operation,
      reason: 'Previously verified client evidence disappeared or changed in this revision.', action: 'Confirm the removal or restore the exact client-to-contract evidence.' });
  }
  const recognized = new Set(bindingPlan.entries.flatMap(entry => entry.evidence?.file ? [entry.evidence.file] : entry.binding ? [entry.binding.module] : []));
  for (const path of new Set(oldPlan.entries.filter(entry => entry.status === 'unsupported' || entry.status === 'conflict').flatMap(entry => entry.evidence?.file ? [entry.evidence.file] : []))) {
    if (!recognized.has(path)) scopeReview('discovery-candidate-unchecked', path, 'A previously recognized but unresolved client disappeared from the evidence; this is not proof that its calls are gone.');
  }
  for (const ref of oldPlan.authorized) if (!bindingPlan.authorized.includes(ref)) findings.push({ status: 'needs-review', kind: 'discovery-authorization-lost', path: 'arch.client-sources.json', ref, reason: 'The current registry no longer authorizes writes for this component.', action: 'Confirm the intended withdrawal of write authorization.' });
  for (const [side, invalid] of [['base', before.invalid], ['current', after.invalid]] as const) for (const binding of invalid) {
    findings.push({ status: 'needs-review', kind: 'unverified-binding', path: binding.module, target: binding.ref, operation: binding.operation,
      reason: `The ${side} source slice has no verifiable local export/member for ${binding.export}.${binding.member}.`, action: 'Confirm the module, export and source scope; preserve the binding until reviewed.' });
  }
  if (!headHasMap && !bindingPlan.configured && !bindingPlan.entries.length) findings.push({ status: 'needs-review', kind: 'bindings-absent', path: mapPath, reason: 'No stored bindings or verified client candidates in this input; absence of calls is not established.', action: 'Review and establish bindings.' });
  let newBindings = 0;
  let managedDiscovery = true;
  const facts = after.groups.flatMap(group => group.facts);
  const discoveredBindings = new Set(map.bindings.filter(binding => binding.origin).map(bindingKey));
  const canWrite = (key: string, ref: string) => discoveredBindings.has(key) ? bindingPlan.authorized.includes(ref) : Boolean(map.managed?.includes(ref));
  const oldConsumers = new Set([...previous.values()].map(fact => fact.binding));
  for (const entry of bindingPlan.entries) {
    entry.calls = facts.filter(fact => fact.binding === entry.key).map(({ path, line, ref }) => ({ path, line, ref }));
    if (entry.status === 'unchanged') {
      if (entry.calls.length || !oldConsumers.has(entry.key)) continue;
      entry.status = 'orphaned';
      entry.question = 'Was the last caller intentionally removed? Keep the binding until an owner confirms.';
    }
    const eligible = entry.status === 'new' && entry.calls.length > 0 && entry.calls.every(call => canWrite(entry.key, call.ref));
    if (eligible) newBindings++; else managedDiscovery = false;
    const first = entry.calls[0];
    findings.push({ status: eligible ? 'stale' : 'needs-review', kind: `binding-${entry.status}`, path: first?.path ?? entry.evidence?.file ?? mapPath,
      line: first?.line ?? entry.evidence?.line, target: entry.binding?.ref, operation: entry.binding?.operation,
      reason: entry.question ?? (eligible ? 'An evidenced managed client method is missing from bindings.' : 'The discovered method has no proven managed consumer.'), action: 'Review the bindings plan.' });
  }
  const bindingWrite = newBindings && managedDiscovery ? { path: mapPath, before: mapBefore, after: `${JSON.stringify({ ...storedMap, bindings: map.bindings }, null, 2)}\n` } : undefined;
  const registryWrite = bindingWrite && bindingPlan.registryWrite;
  const edits: Edit[] = [];
  const add = (fact: Fact, status: Finding['status'], kind: string, reason: string, field?: string) => findings.push({ status, kind, ref: fact.ref, target: fact.target, operation: fact.operation, ...(field ? { direction: 'response', field } : {}), path: fact.path, line: fact.line, reason, action: status === 'matched' ? 'No change' : 'Verify this declaration against the local call site' });
  for (const fact of facts) {
    const schema = bindingPlan.responseSchemas.get(fact.binding);
    const declared = declarations.get(fact.ref)?.spec.architecture.interactions?.find(edge => edge.target === fact.target && edge.type === fact.type)?.operations?.find(operation => operation.name === fact.operation)?.response?.schemaFields;
    for (const field of new Set([...fact.used, ...(fact.selected ?? [])])) {
      if ((schema && contradictsResponse(schema, field)) || (declared?.length && !declared.some(path => path === field || path.startsWith(`${field}.`) || path.startsWith(`${field}[].`)))) {
        const aggregateFact = current.get(factKey(fact));
        if (aggregateFact) aggregateFact.incomplete = true;
        add(fact, 'needs-review', 'response-contract-disagreement', 'The observed field conflicts with the available response contract.', field);
      }
    }
  }
  for (const path of changed) if (matches(path, config) && !script.test(path)) findings.push({ status: 'unsupported', kind: 'language', path, reason: sourceSupport(path).reason ?? 'No source adapter', action: 'Review the native configuration or sidecar' });
  const retainedBindings = new Set(storedMap.bindings.map(entry => JSON.stringify(entry)));
  for (const binding of oldMap.bindings) if (!retainedBindings.has(JSON.stringify(binding))) findings.push({ status: 'needs-review', kind: 'binding-coverage-lost', path: mapPath, target: binding.ref, operation: binding.operation, reason: 'A previously checked binding was removed or changed.', action: 'Confirm the change and recheck consumers.' });
  for (const path of before.loaded.keys()) if (afterFiles.has(path) && !matches(path, config)) findings.push({ status: 'needs-review', kind: 'source-coverage-lost', path, reason: 'The current config no longer includes a previously checked source.', action: 'Review the narrower include/exclude scope.' });
  if (options.verifyCatalog) {
    const stored = await afterRead(config.output);
    const expected = await encodeCatalogYaml(await extractCatalog([...after.loaded].map(([path, text]) => ({ path, text })), config, configPath));
    if (stored === undefined || canonicalLines(stored) !== expected) findings.push({ status: 'stale', kind: 'catalog-freshness', path: config.output, reason: 'Catalog differs from generation at the selected revision.', action: 'Regenerate and review the catalog at that revision.' });
  }
  const insertedRelations = new Set<string>();
  const insertions = new Map<string, { edit: Edit; operations: string[]; relations: string[] }>();
  for (const [key, fact] of [...current].sort(([left], [right]) => left.localeCompare(right, 'en'))) {
    const old = previous.get(key);
    if (!changed.has(fact.path) && !changed.has(mapPath) && !Object.keys(bindingPlan.inputDigests).some(path => changed.has(path)) && old && old.path === fact.path && equalSet(old.used, fact.used) && equalSet(old.selected ?? [], fact.selected ?? []) && old.incomplete === fact.incomplete) continue;
    const declaration = declarations.get(fact.ref);
    const edge = declaration?.spec.architecture.interactions?.find(edge => edge.target === fact.target && edge.type === fact.type);
    const operation = edge?.operations?.find(operation => operation.name === fact.operation);
    if (!edge || (fact.type === 'calls' && !operation)) add(fact, 'stale', !edge ? 'missing-relation' : 'missing-operation', 'Mapped code fact has no matching declaration.');
    else add(fact, 'matched', 'relation', 'Mapped code fact has a matching declaration.');
    if (fact.incomplete) add({ ...fact, ...fact.issue }, 'needs-review', 'incomplete-response', 'Message escapes typed field analysis or selection is not literal.');
    const managed = declaration && canWrite(fact.binding, fact.ref) && !fact.incomplete;
    const location = declaration?.spec.architecture.source;
    const textAt = location && after.loaded.get(location.path);
    if (managed && location && textAt && (!edge || (fact.type === 'calls' && !operation))) {
      const lines = textAt.split(/\r?\n/);
      const start = location.line - 2;
      const end = lines.findIndex((entry, index) => index > start && /^\s*\*\/\s*$/.test(entry));
      let message = false;
      const block = end > start && /^\s*\/\*\*\s*$/.test(lines[start] ?? '') && lines.slice(start + 1, end).every(entry => {
        if (message) {
          if (/^\s*\*\s+@arch end\s*$/.test(entry)) message = false;
          return /^\s*\*(?:\s|$)/.test(entry);
        }
        if (!/^\s*\*\s+@arch\s/.test(entry)) return false;
        message = /@arch (?:request|response)\s+\{\s*$/.test(entry);
        return true;
      }) && !message;
      const existing = edge?.source?.line;
      const blockEnd = block ? end : -1;
      let boundary = existing ?? blockEnd;
      while (existing && boundary < blockEnd && /^\s*\*\s+@arch (?:operation|request|response)\b/.test(lines[boundary])) {
        const multiline = /@arch (?:request|response)\b/.test(lines[boundary]) && !lines[boundary].trimEnd().endsWith('}');
        if (!multiline) boundary++;
        else {
          const endMessage = lines.findIndex((line, index) => index > boundary && index < blockEnd && /^\s*\*\s+@arch end\s*$/.test(line));
          if (endMessage === -1) { boundary = -1; break; }
          boundary = endMessage + 1;
        }
      }
      const prefix = lines[location.line - 1]?.match(/^(\s*\*\s+)@arch/)?.[1];
      if (block && prefix && boundary >= 0 && (!edge || edge.source?.path === location.path)) {
        const relation = JSON.stringify([fact.ref, fact.type, fact.target]);
        const tags = [...(!edge && !insertedRelations.has(relation) ? [`${fact.type} ${fact.target}`] : []), ...(fact.operation ? [`operation ${fact.operation}`] : [])];
        insertedRelations.add(relation);
        if (fact.type === 'calls' && fact.responseType && (fact.used.size || fact.selected?.length)) {
          tags.push(`response ${JSON.stringify({ type: fact.responseType, ...(fact.selected?.length ? { selectedFields: fact.selected } : {}), ...(fact.used.size ? { usedFields: [...fact.used].sort() } : {}) })}`);
        }
        const inserted = tags.map(tag => `${prefix}@arch ${tag}`).join('\n');
        const key = JSON.stringify([location.path, boundary]);
        const insertion = insertions.get(key) ?? { edit: { path: location.path, line: boundary + 1, before: lines[boundary], after: '', digest: checksum(textAt) }, operations: [], relations: [] };
        (edge ? insertion.operations : insertion.relations).push(inserted);
        insertions.set(key, insertion);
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
    const request = lines[responseLine - 1] ?? '';
    if (/^\s*(?:\*|\/\/)\s+@arch request\b/.test(request)) {
      if (request.trimEnd().endsWith('}')) responseLine++;
      else responseLine = lines.findIndex((line, index) => index >= responseLine && /^\s*\*\s+@arch end\s*$/.test(line)) + 2;
    }
    const opening = lines[responseLine - 1];
    const tag = /^(\s*(?:\*|\/\/)\s+)@arch response\b/.exec(opening ?? '');
    if (!tag || !response || (equalSet(used, wanted) && !selectionChanged)) continue;
    const multiline = !opening.trimEnd().endsWith('}');
    const stop = multiline ? lines.findIndex((line, index) => index >= responseLine && /^\s*\*\s+@arch end\s*$/.test(line)) : responseLine - 1;
    if (stop < responseLine - 1) continue;
    const updated = { ...response, ...(fact.selected?.length ? { selectedFields: fact.selected } : {}) };
    if (wanted.length) updated.usedFields = wanted; else delete updated.usedFields;
    const prefix = tag[1];
    const payload = multiline ? JSON.stringify(updated, null, 2).replaceAll('\n', `\n${prefix}`) : JSON.stringify(updated);
    edits.push({ path, line: responseLine, count: stop - responseLine + 2, before: lines.slice(responseLine - 1, stop + 1).join('\n'),
      after: `${prefix}@arch response ${payload}${multiline ? `\n${lines[stop]}` : ''}`, digest: checksum(text) });
  }
  for (const { edit, operations, relations } of insertions.values()) edits.push({ ...edit, after: [...operations, ...relations, edit.before].join('\n') });
  for (const [key, fact] of previous) if (!current.has(key)) {
    const entity = declarations.get(fact.ref);
    if (entity?.spec.architecture.interactions?.some(edge => edge.target === fact.target && edge.type === fact.type && (!fact.operation || !edge.operations?.length || edge.operations.some(operation => operation.name === fact.operation)))) add(fact, 'needs-review', 'possibly-removed-dependency', 'No remaining mapped call site; preserve manual detail until removal is justified.');
    else if (!entity) add(fact, 'needs-review', 'module-removed', 'Previously mapped business module is no longer declared. Check incoming references.');
  }
  findings.sort((left, right) => left.path.localeCompare(right.path, 'en') || (left.line ?? 0) - (right.line ?? 0) || JSON.stringify(left).localeCompare(JSON.stringify(right), 'en'));
  const discovery = { ...bindingPlan.scope, previous: { ...oldPlan.scope, paths: oldPlan.paths, include: previousConfig?.include, exclude: previousConfig?.exclude }, current: { paths: bindingPlan.paths, include: config.include, exclude: config.exclude }, lostPaths: skippedPaths, removedPaths, recognized: recognized.size };
  return { report: { version: '1', base, head, worktree: Boolean(options.worktree), coverage: { files: after.loaded.size, changed: changed.size, bindings: storedMap.bindings.length, config: configPath, baseConfigPresent: Boolean(previousConfig), headBindingsPresent: headHasMap, discovery }, findings, bindings: bindingPlan.entries }, edits, bindingWrite, registryWrite,
    config, inputs: observed, sources: after.loaded };
}