import ts from 'typescript';
import { parseDocument } from 'yaml';
import { createHash } from 'node:crypto';

export type Binding = { module: string; export: string; member: string; ref: string; type: 'calls' | 'reads' | 'writes'; operation?: string; responseType?: string; selectArgument?: number; origin?: { contract: string; pointer: string; operationSha256: string } };
export type Mapping = { version: '1'; bindings: Binding[]; managed?: string[] };
type Source = { module: string; contract: string; format: 'openapi-typescript-codegen' | 'adapter'; discovered?: true };
type PlanEntry = { key: string; status: 'new' | 'unchanged' | 'changed' | 'orphaned' | 'conflict' | 'unsupported'; binding?: Binding;
  evidence?: { file: string; line: number; contract: string; pointer: string; sha256: string }; question?: string; calls?: { path: string; line: number; ref: string }[] };
export const safeBindingPath = (path: string) => /^(?:[\w.-]+\/)*[\w.-]+$/.test(path) && !path.split('/').some(part => ['.', '..', '.git', 'node_modules', 'vendor', '.local', '.demo'].includes(part));
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const bindingKey = (entry: Binding) => JSON.stringify([entry.module, entry.export, entry.member]);
export const discoveryPath = 'arch.client-sources.json';
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const literal = (node: ts.Node | undefined) => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;
const codeFile = /\.[cm]?[tj]sx?$/i;
const contractFile = /\.(?:ya?ml|json)$/i;
const discoverable = (path: string) => safeBindingPath(path) && !path.split('/').some(part => part.startsWith('.') || /^(?:secrets?|credentials?|private|fixtures?|tests?|__tests__)(?:\.|$)/i.test(part));

export function discoveryPaths(files: string[], scope: { enabled: boolean; clientDirectories: string[]; contractDirectories: string[] }) {
  const inside = (path: string, roots: string[]) => roots.some(root => path.startsWith(`${root}/`));
  const safe = scope.enabled ? files.filter(discoverable) : [];
  return {
    clients: safe.filter(path => codeFile.test(path) && inside(path, scope.clientDirectories)).sort(),
    contracts: safe.filter(path => contractFile.test(path) && inside(path, scope.contractDirectories)).sort(),
  };
}

function endpoints(source: ts.SourceFile, format: Source['format']) {
  const found: { export: string; member: string; path: string; verb: string; line: number }[] = [];
  const issues: { line: number; reason: string }[] = [];
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const issue = (node: ts.Node, reason: string) => issues.push({ line: lineOf(node), reason });
  const visitGenerated = (name: string, node: ts.MethodDeclaration) => {
    if (!node.body || !/\b__request\s*\(/.test(node.body.getText(source))) return;
    const unrecognized = () => issue(node, 'The generated client request does not declare one static method and URL.');
    if (!ts.isIdentifier(node.name)) return unrecognized();
    const [statement] = node.body.statements;
    if (node.body.statements.length !== 1 || !ts.isReturnStatement(statement) || !statement.expression || !ts.isCallExpression(statement.expression)) return unrecognized();
    const call = statement.expression;
    if (!ts.isIdentifier(call.expression) || call.expression.text !== '__request' || !call.arguments[1] || !ts.isObjectLiteralExpression(call.arguments[1])) return unrecognized();
    const options = call.arguments[1];
    if (options.properties.some(property => ts.isSpreadAssignment(property) || (property.name && ts.isComputedPropertyName(property.name)))) return unrecognized();
    const option = (key: string) => {
      const properties = options.properties.filter(property => ts.isPropertyAssignment(property) && property.name.getText(source).replace(/^['"]|['"]$/g, '') === key);
      return properties.length === 1 && ts.isPropertyAssignment(properties[0]) ? literal(properties[0].initializer) : undefined;
    };
    const path = option('url');
    const verb = option('method');
    if (!path?.startsWith('/') || !verb || !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)$/.test(verb)) return unrecognized();
    found.push({ export: name, member: node.name.text, line: lineOf(node), path, verb });
  };
  const handled = new Set<ts.Node>();
  for (const statement of source.statements) {
    if (!ts.canHaveModifiers(statement) || !ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (format === 'openapi-typescript-codegen' && ts.isClassDeclaration(statement) && statement.name) {
      for (const member of statement.members) if (ts.isMethodDeclaration(member) && member.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword)) visitGenerated(statement.name.text, member);
    } else if (format === 'adapter' && ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer && ts.isObjectLiteralExpression(declaration.initializer)) {
        for (const member of declaration.initializer.properties) {
          const tags = ts.getJSDocTags(member).filter(tag => tag.tagName.text === 'archEndpoint');
          if (!tags.length) continue;
          handled.add(member);
          const endpoint = tags.length === 1 && typeof tags[0].comment === 'string' ? /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE) (\/\S*)$/.exec(tags[0].comment.trim()) : undefined;
          const supported = (ts.isMethodDeclaration(member) && member.body) || (ts.isPropertyAssignment(member) && (ts.isArrowFunction(member.initializer) || ts.isFunctionExpression(member.initializer)));
          const name = member.name;
          if (endpoint && supported && name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) found.push({ export: declaration.name.text, member: name.text, line: lineOf(member), verb: endpoint[1], path: endpoint[2] });
          else issue(member, 'The declared endpoint must be one static route on an exported adapter method or function property.');
        }
      }
    }
  }
  if (format === 'adapter') {
    const walk = (node: ts.Node): void => {
      if (!handled.has(node) && (ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node)) && ts.getJSDocTags(node).some(tag => tag.tagName.text === 'archEndpoint')) issue(node, 'The annotated endpoint has no supported exported adapter.');
      ts.forEachChild(node, walk);
    };
    walk(source);
  }
  const routes = new Set<string>();
  for (const method of found) {
    const route = `${method.verb} ${method.path}`;
    if (routes.has(route)) issues.push({ line: method.line, reason: `More than one client member declares ${route}.` });
    routes.add(route);
  }
  return { methods: found, issues };
}

export async function planBindings(read: (path: string) => Promise<string | undefined>, current: Mapping, files: string[]) {
  const registry = await read(discoveryPath);
  const entries: PlanEntry[] = [];
  const responseSchemas = new Map<string, { root: unknown; schemas: Record<string, unknown> }>();
  const managed = new Set(current.managed ?? []);
  const inputDigests: Record<string, string> = {};
  if (registry !== undefined) inputDigests[discoveryPath] = hash(registry);
  const settings: unknown = registry === undefined ? { version: '1', managed: [], sources: [] } : parseJson(registry);
  if (!record(settings) || settings.version !== '1' || Object.keys(settings).some(key => !['version', 'managed', 'sources', 'discovery'].includes(key)) ||
    !Array.isArray(settings.sources) || settings.sources.length > 1000 || !Array.isArray(settings.managed) || settings.managed.length > 1000 ||
    settings.managed.some(ref => typeof ref !== 'string' || !/^component:[a-z0-9._-]+\/[a-z0-9._-]+$/.test(ref))) throw new Error('Invalid arch.client-sources.json');
  for (const ref of settings.managed) managed.add(ref);
  const discovery = settings.discovery ?? {};
  if (!record(discovery) || Object.keys(discovery).some(key => !['enabled', 'clientDirectories', 'contractDirectories'].includes(key)) || (discovery.enabled !== undefined && typeof discovery.enabled !== 'boolean')) throw new Error('Invalid client discovery settings');
  const directories = (value: unknown, fallback: string[]) => {
    if (value === undefined) return fallback;
    if (!Array.isArray(value) || value.length > 32 || value.some(path => typeof path !== 'string' || !safeBindingPath(path) || path.split('/').some(part => part.startsWith('.')))) throw new Error('Expected bounded local client discovery directories');
    return value as string[];
  };
  const clientDirectories = directories(discovery.clientDirectories, ['src']);
  const contractDirectories = directories(discovery.contractDirectories, ['api', 'contracts', 'openapi']);
  const scope = { enabled: discovery.enabled !== false, clientDirectories: [...new Set(clientDirectories)].sort(), contractDirectories: [...new Set(contractDirectories)].sort(), inspectedClients: 0, inspectedContracts: 0 };
  const paths = discoveryPaths(files, scope);
  const formatNames = ['adapter', 'openapi-typescript-codegen'] as const;
  const registered: Source[] = [];
  for (const item of settings.sources) {
    if (!record(item) || Object.keys(item).some(key => !['module', 'contract', 'format', 'discovered'].includes(key)) || typeof item.module !== 'string' || !safeBindingPath(item.module) || !codeFile.test(item.module) ||
      typeof item.contract !== 'string' || !safeBindingPath(item.contract) || !contractFile.test(item.contract) || !formatNames.includes(item.format as Source['format']) || (item.discovered !== undefined && item.discovered !== true)) throw new Error('Invalid local client source entry');
    registered.push(item as Source);
  }
  let bytes = 0;
  const cached = new Map<string, string | undefined>();
  const inspect = async (path: string) => {
    if (cached.has(path)) return cached.get(path);
    const text = await read(path);
    cached.set(path, text);
    if (text !== undefined) {
      bytes += Buffer.byteLength(text);
      if (bytes > 40 * 1024 * 1024) throw new Error('Client evidence exceeds 40 MiB; narrow discovery directories');
      inputDigests[path] = hash(text);
    }
    return text;
  };
  const parseContract = (text: string, path: string): unknown => {
    const yaml = parseDocument(text, { uniqueKeys: true, schema: 'core' });
    if (yaml.errors.length || yaml.warnings.length) throw new Error(`Invalid OpenAPI client evidence: ${path}`);
    return yaml.toJS({ maxAliasCount: 0 });
  };
  const declaredContracts = new Map<string, string[]>();
  const detected: Source[] = [];
  const unsupported = (file: string, line: number, question: string) => entries.push({ key: `${file}:${line}:${question}`, status: 'unsupported',
    evidence: { file, line, contract: '', pointer: '', sha256: inputDigests[file] ?? '' }, question });
  if (scope.enabled) {
    const { clients: clientFiles, contracts: contractFiles } = paths;
    if (contractFiles.length > 1000 || clientFiles.length > 10000) throw new Error('Too many files in client discovery; narrow the configured directories');
    for (const path of contractFiles) {
      const text = await inspect(path);
      scope.inspectedContracts++;
      if (!text?.includes('x-arch-clients')) continue;
      const definition = parseContract(text, path);
      if (!record(definition) || !Object.hasOwn(definition, 'x-arch-clients')) continue;
      const clients = definition['x-arch-clients'];
      if (!Array.isArray(clients) || !clients.length || clients.length > 1000 || clients.some(client => typeof client !== 'string' || !discoverable(client) || !codeFile.test(client))) throw new Error(`Invalid x-arch-clients: ${path}`);
      for (const client of new Set(clients as string[])) declaredContracts.set(client, [...(declaredContracts.get(client) ?? []), path]);
    }
    for (const path of clientFiles) {
      const text = await inspect(path);
      scope.inspectedClients++;
      if (!text) continue;
      const contracts = declaredContracts.get(path) ?? [];
      if (!contracts.length && !/@archEndpoint\b|\b__request\b/.test(text)) continue;
      const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      let found = registered.some(source => !source.discovered && source.module === path);
      for (const format of formatNames) {
        if (registered.some(source => !source.discovered && source.module === path && source.format === format)) continue;
        const { methods, issues } = endpoints(file, format);
        for (const issue of issues) unsupported(path, issue.line, issue.reason);
        found ||= Boolean(methods.length || issues.length);
        if (!methods.length) continue;
        if (!contracts.length) unsupported(path, methods[0].line, `Which local contract owns ${methods[0].verb} ${methods[0].path}? No exact source provenance was found.`);
        for (const contract of contracts) detected.push({ module: path, contract, format, discovered: true });
      }
      if (!found && contracts.length) unsupported(path, 1, 'A local contract declares this client, but it has no supported exported endpoint.');
    }
    for (const path of declaredContracts.keys()) if (!clientFiles.includes(path)) unsupported(path, 1, 'A local contract declares this client, but the client is missing or outside the inspected scope.');
  }
  const candidates = new Map<string, PlanEntry[]>();
  const explicit = registered.filter(source => !source.discovered);
  const modules = new Set([...registered, ...detected].map(source => source.module));
  for (const source of [...explicit, ...detected]) {
    const [code, contractText] = await Promise.all([inspect(source.module), inspect(source.contract)]);
    if (code === undefined || contractText === undefined) {
      entries.push({ key: `${source.module}:${source.contract}`, status: 'unsupported', question: 'Where are the configured client and its local contract at this revision?' });
      continue;
    }
    const contract = parseContract(contractText, source.contract);
    if (!record(contract) || typeof contract.openapi !== 'string' || !/^3\.[01]\./.test(contract.openapi) || !record(contract.paths) || typeof contract['x-arch-ref'] !== 'string' || !/^api:[a-z0-9._-]+\/[a-z0-9._-]+$/.test(contract['x-arch-ref'])) throw new Error(`OpenAPI client evidence requires paths and x-arch-ref: ${source.contract}`);
    const file = ts.createSourceFile(source.module, code, ts.ScriptTarget.Latest, true);
    const { methods, issues } = endpoints(file, source.format);
    if (!source.discovered) for (const issue of issues) unsupported(source.module, issue.line, issue.reason);
    if (!methods.length && !issues.length) unsupported(source.module, 1, 'Which exported methods declare an endpoint in the configured client format?');
    for (const method of methods) {
      const path = contract.paths[method.path];
      const operation = record(path) ? path[method.verb.toLowerCase()] : undefined;
      const key = JSON.stringify([source.module, method.export, method.member]);
      const evidence = { file: source.module, line: method.line, contract: source.contract,
        pointer: `/paths/${method.path.replaceAll('~', '~0').replaceAll('/', '~1')}/${method.verb.toLowerCase()}`, sha256: hash(contractText) };
      if (!record(operation) || typeof operation.operationId !== 'string' || !/^[\w.-]{1,160}$/.test(operation.operationId)) {
        entries.push({ key, status: 'unsupported', evidence, question: 'Which operation owns this exact HTTP method and path in the declared contract?' });
        continue;
      }
      const response = record(operation.responses) ? operation.responses['200'] : undefined;
      const content = record(response) && record(response.content) ? response.content['application/json'] : undefined;
      const schema = record(content) ? content.schema : undefined;
      const responseType = record(schema) && typeof schema.$ref === 'string' ? /^#\/components\/schemas\/([\w.-]{1,160})$/.exec(schema.$ref)?.[1] : undefined;
      const schemas = record(contract.components) && record(contract.components.schemas) ? contract.components.schemas : {};
      if (record(schema)) responseSchemas.set(key, { root: schema, schemas });
      const binding: Binding = { module: source.module, export: method.export, member: method.member, type: 'calls', ref: contract['x-arch-ref'], operation: operation.operationId,
        ...(responseType && Object.hasOwn(schemas, responseType) ? { responseType } : {}),
        ...(source.discovered ? { origin: { contract: source.contract, pointer: evidence.pointer, operationSha256: hash(JSON.stringify([contract['x-arch-ref'], operation, responseType && schemas[responseType]])) } } : {}) };
      const choices = candidates.get(key) ?? [];
      choices.push({ key, status: 'new', binding, evidence });
      candidates.set(key, choices);
    }
  }
  const existing = new Map(current.bindings.map(binding => [bindingKey(binding), binding]));
  const proposed = [...current.bindings];
  for (const [key, choices] of candidates) {
    const old = existing.get(key);
    if (choices.length !== 1) {
      entries.push(...choices.map(choice => ({ ...choice, status: 'conflict' as const, question: 'Which configured contract is authoritative for this client method?' })));
      continue;
    }
    const choice = choices[0];
    if (!old) {
      entries.push(choice);
      proposed.push(choice.binding!);
    } else if (old.ref !== choice.binding!.ref || old.operation !== choice.binding!.operation || old.type !== choice.binding!.type || (old.responseType && choice.binding!.responseType && old.responseType !== choice.binding!.responseType) || (old.origin && JSON.stringify(old.origin) !== JSON.stringify(choice.binding!.origin))) {
      entries.push({ ...choice, status: 'changed', question: 'Confirm the contract change and update the versioned binding; the existing entry was preserved.' });
    } else entries.push({ ...choice, status: 'unchanged' });
  }
  for (const [key, old] of existing) if ((old.origin || modules.has(old.module)) && !candidates.has(key)) entries.push({ key, binding: old, status: 'orphaned', question: 'Is it safe to remove this prior binding? Review remaining consumers and contract provenance first.' });
  const nextSources = [...registered];
  for (const source of detected) if (!nextSources.some(entry => entry.module === source.module && entry.contract === source.contract && entry.format === source.format) &&
    entries.some(entry => entry.status === 'new' && entry.binding?.module === source.module && entry.evidence?.contract === source.contract)) nextSources.push(source);
  entries.sort((left, right) => left.key.localeCompare(right.key, 'en') || (left.evidence?.contract ?? '').localeCompare(right.evidence?.contract ?? '', 'en'));
  return { entries, proposed: { version: '1' as const, bindings: proposed, ...(managed.size ? { managed: [...managed] } : {}) },
    registryWrite: nextSources.length > registered.length ? { path: discoveryPath, before: registry, after: `${JSON.stringify({ ...settings, sources: nextSources }, null, 2)}\n` } : undefined,
    inputDigests, configured: registry !== undefined, authorized: settings.managed as string[], scope, paths, responseSchemas };
}

export function contradictsResponse(schema: { root: unknown; schemas: Record<string, unknown> }, path: string) {
  let node = schema.root;
  const resolveLocal = (value: unknown) => {
    for (let depth = 0; depth < 16 && record(value) && typeof value.$ref === 'string'; depth++) {
      const name = /^#\/components\/schemas\/([\w.-]+)$/.exec(value.$ref)?.[1];
      if (!name || !Object.hasOwn(schema.schemas, name)) return undefined;
      value = schema.schemas[name];
    }
    return value;
  };
  for (const segment of path.split('.')) {
    node = resolveLocal(node);
    if (!record(node) || node.allOf || node.anyOf || node.oneOf || node.$ref) return false;
    const array = segment.endsWith('[]');
    const field = array ? segment.slice(0, -2) : segment;
    if (!record(node.properties) || !Object.hasOwn(node.properties, field)) {
      return node.additionalProperties === false || (typeof node.type === 'string' && node.type !== 'object');
    }
    node = resolveLocal(node.properties[field]);
    if (array && record(node)) {
      if (typeof node.type === 'string' && node.type !== 'array') return true;
      node = node.items;
    }
  }
  return false;
}

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    if (parseDocument(text, { uniqueKeys: true, schema: 'json' }).errors.length) throw new Error('Invalid JSON keys');
    return value;
  } catch { throw new Error('Invalid client source registry JSON'); }
}