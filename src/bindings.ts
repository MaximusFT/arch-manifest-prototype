import ts from 'typescript';
import { parseDocument } from 'yaml';
import { createHash } from 'node:crypto';

export type Binding = { module: string; export: string; member: string; ref: string; type: 'calls' | 'reads' | 'writes'; operation?: string; responseType?: string; selectArgument?: number };
export type Mapping = { version: '1'; bindings: Binding[]; managed?: string[] };
type Source = { module: string; contract: string; format: 'openapi-typescript-codegen' | 'adapter' };
type PlanEntry = { key: string; status: 'new' | 'unchanged' | 'changed' | 'orphaned' | 'conflict' | 'unsupported'; binding?: Binding;
  evidence?: { file: string; line: number; contract: string; pointer: string; sha256: string }; question?: string; calls?: { path: string; line: number; ref: string }[] };
export const safeBindingPath = (path: string) => /^(?:[\w.-]+\/)*[\w.-]+$/.test(path) && !path.split('/').some(part => ['.', '..', '.git', 'node_modules', 'vendor', '.local', '.demo'].includes(part));
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const bindingKey = (entry: Binding) => JSON.stringify([entry.module, entry.export, entry.member]);
export const discoveryPath = 'arch.client-sources.json';
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const literal = (node: ts.Node | undefined) => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;

function endpoints(source: ts.SourceFile, format: Source['format']) {
  const found: { export: string; member: string; path: string; verb: string; line: number }[] = [];
  const visitMember = (name: string, node: ts.MethodDeclaration) => {
    if (!node.body || !ts.isIdentifier(node.name)) return;
    const member = node.name.text;
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    if (format === 'adapter') {
      const tags = ts.getJSDocTags(node).filter(tag => tag.tagName.text === 'archEndpoint');
      const endpoint = tags.length === 1 && typeof tags[0].comment === 'string' ? /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE) (\/\S*)$/.exec(tags[0].comment.trim()) : undefined;
      if (endpoint) found.push({ export: name, member, line, verb: endpoint[1], path: endpoint[2] });
      return;
    }
    const [statement] = node.body.statements;
    if (node.body.statements.length !== 1 || !ts.isReturnStatement(statement) || !statement.expression || !ts.isCallExpression(statement.expression)) return;
    const call = statement.expression;
    if (!ts.isIdentifier(call.expression) || call.expression.text !== '__request' || !call.arguments[1] || !ts.isObjectLiteralExpression(call.arguments[1])) return;
    const options = call.arguments[1];
    if (options.properties.some(property => ts.isSpreadAssignment(property) || (property.name && ts.isComputedPropertyName(property.name)))) return;
    const option = (key: string) => {
      const properties = options.properties.filter(property => ts.isPropertyAssignment(property) && property.name.getText(source).replace(/^['"]|['"]$/g, '') === key);
      return properties.length === 1 && ts.isPropertyAssignment(properties[0]) ? literal(properties[0].initializer) : undefined;
    };
    const path = option('url');
    const verb = option('method');
    if (path?.startsWith('/') && verb && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)$/.test(verb)) found.push({ export: name, member, line, path, verb });
  };
  for (const statement of source.statements) {
    if (!ts.canHaveModifiers(statement) || !ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (format === 'openapi-typescript-codegen' && ts.isClassDeclaration(statement) && statement.name) {
      for (const member of statement.members) if (ts.isMethodDeclaration(member) && member.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword)) visitMember(statement.name.text, member);
    } else if (format === 'adapter' && ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer && ts.isObjectLiteralExpression(declaration.initializer)) {
        for (const member of declaration.initializer.properties) if (ts.isMethodDeclaration(member)) visitMember(declaration.name.text, member);
      }
    }
  }
  return found;
}

export async function planBindings(read: (path: string) => Promise<string | undefined>, current: Mapping) {
  const registry = await read(discoveryPath);
  const entries: PlanEntry[] = [];
  const managed = new Set(current.managed ?? []);
  const inputDigests: Record<string, string> = {};
  if (registry === undefined) return { entries, proposed: current, inputDigests, configured: false };
  inputDigests[discoveryPath] = hash(registry);
  const settings: unknown = parseJson(registry);
  if (!record(settings) || settings.version !== '1' || Object.keys(settings).some(key => !['version', 'managed', 'sources'].includes(key)) ||
    !Array.isArray(settings.sources) || settings.sources.length > 1000 || !Array.isArray(settings.managed) || settings.managed.length > 1000 ||
    settings.managed.some(ref => typeof ref !== 'string' || !/^component:[a-z0-9._-]+\/[a-z0-9._-]+$/.test(ref))) throw new Error('Invalid arch.client-sources.json');
  for (const ref of settings.managed) managed.add(ref);
  const candidates = new Map<string, PlanEntry[]>();
  const modules = new Set<string>();
  for (const item of settings.sources) {
    if (!record(item) || Object.keys(item).some(key => !['module', 'contract', 'format'].includes(key)) || typeof item.module !== 'string' || !safeBindingPath(item.module) || !/\.[cm]?[tj]s$/.test(item.module) ||
      typeof item.contract !== 'string' || !safeBindingPath(item.contract) || !/\.(?:ya?ml|json)$/.test(item.contract) || !['adapter', 'openapi-typescript-codegen'].includes(String(item.format))) throw new Error('Invalid local client source entry');
    const source = item as Source;
    modules.add(source.module);
    const [code, contractText] = await Promise.all([read(source.module), read(source.contract)]);
    if (code === undefined || contractText === undefined) {
      entries.push({ key: `${source.module}:${source.contract}`, status: 'unsupported', question: 'Where are the configured client and its local contract at this revision?' });
      continue;
    }
    inputDigests[source.module] = hash(code);
    inputDigests[source.contract] = hash(contractText);
    const yaml = parseDocument(contractText, { uniqueKeys: true, schema: 'core' });
    if (yaml.errors.length || yaml.warnings.length) throw new Error(`Invalid OpenAPI client evidence: ${source.contract}`);
    const contract: unknown = yaml.toJS({ maxAliasCount: 0 });
    if (!record(contract) || typeof contract.openapi !== 'string' || !/^3\.[01]\./.test(contract.openapi) || !record(contract.paths) || typeof contract['x-arch-ref'] !== 'string' || !/^api:[a-z0-9._-]+\/[a-z0-9._-]+$/.test(contract['x-arch-ref'])) throw new Error(`OpenAPI client evidence requires paths and x-arch-ref: ${source.contract}`);
    const file = ts.createSourceFile(source.module, code, ts.ScriptTarget.Latest, true);
    const methods = endpoints(file, source.format);
    if (!methods.length) entries.push({ key: source.module, status: 'unsupported', question: 'Which exported methods declare an endpoint in the configured client format?' });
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
      const binding: Binding = { module: source.module, export: method.export, member: method.member, type: 'calls', ref: contract['x-arch-ref'], operation: operation.operationId,
        ...(responseType && record(contract.components) && record(contract.components.schemas) && Object.hasOwn(contract.components.schemas, responseType) ? { responseType } : {}) };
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
    } else if (old.ref !== choice.binding!.ref || old.operation !== choice.binding!.operation || old.type !== choice.binding!.type || (old.responseType && choice.binding!.responseType && old.responseType !== choice.binding!.responseType)) {
      entries.push({ ...choice, status: 'changed', question: 'Confirm the contract change and update the versioned binding; the existing entry was preserved.' });
    } else entries.push({ ...choice, status: 'unchanged' });
  }
  for (const [key, old] of existing) if (modules.has(old.module) && !candidates.has(key)) entries.push({ key, binding: old, status: 'orphaned', question: 'Is it safe to remove this prior binding? Review remaining consumers first.' });
  entries.sort((left, right) => left.key.localeCompare(right.key, 'en') || (left.evidence?.contract ?? '').localeCompare(right.evidence?.contract ?? '', 'en'));
  return { entries, proposed: { version: '1' as const, bindings: proposed, ...(managed.size ? { managed: [...managed] } : {}) }, inputDigests, configured: true };
}

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    if (parseDocument(text, { uniqueKeys: true, schema: 'json' }).errors.length) throw new Error('Invalid JSON keys');
    return value;
  } catch { throw new Error('Invalid client source registry JSON'); }
}