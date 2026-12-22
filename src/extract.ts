import ts from 'typescript';
import { constants } from 'node:fs';
import { glob, lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { parseEntityRef, stringifyEntityRef } from '@backstage/catalog-model';
import { LineCounter, parseDocument } from 'yaml';
import { mergeCatalogs, validateConfig, type CatalogEntity, type RepoConfig } from './catalog.ts';
import { anchorNested, configLocations, sourceLocations, type Locate } from './locations.ts';
import { scriptPattern } from './source-support.ts';

export type SourceInput = { path: string; text: string };
type Tag = { verb: string; arguments: string[]; description?: string; line: number; payload?: string };
type Comment = { pos: number; end: number; kind: ts.SyntaxKind };
type InteractionType = NonNullable<CatalogEntity['spec']['architecture']['interactions']>[number]['type'];
type Interaction = NonNullable<CatalogEntity['spec']['architecture']['interactions']>[number];
type Operation = NonNullable<Interaction['operations']>[number];
const detailTags = new Set(['operation', 'request', 'response', 'categories']);
const metadataKinds = new Map([
  ['partOf', 'component'], ['owner', 'group'], ['system', 'system'],
]);
const relationKinds = new Map([
  ['provides', 'api'], ['calls', 'api'], ['publishes', 'api'], ['subscribes', 'api'],
  ['dependsOn', 'component'], ['nativeDependsOn', 'component'], ['reads', 'resource'], ['writes', 'resource'],
  ['sharesState', 'resource'], ['hosts', 'component'], ['uses', ''],
]);
const relationTypes = new Map<string, InteractionType>([
  ['calls', 'calls'], ['publishes', 'publishes'], ['subscribes', 'subscribes'],
  ['dependsOn', 'depends-on'], ['reads', 'reads'], ['writes', 'writes'],
  ['sharesState', 'shares-state'], ['hosts', 'hosts'], ['uses', 'uses'],
]);

function fail(path: string, line: number, message: string): never {
  throw new Error(`${path}:${line}: ${message}`);
}

function reference(value: string, kind: string, namespace: string, allowResource = false): string {
  if (!kind && !/^(component|resource):/i.test(value)) {
    throw new Error('uses requires an explicit Component or Resource reference');
  }
  const parsed = parseEntityRef(value, { defaultKind: kind, defaultNamespace: namespace });
  if (kind && parsed.kind.toLowerCase() !== kind && !(kind === 'group' && parsed.kind.toLowerCase() === 'user') &&
    !(allowResource && kind === 'component' && parsed.kind.toLowerCase() === 'resource')) {
    throw new Error(`Expected ${kind} reference: ${value}`);
  }
  return stringifyEntityRef(parsed);
}

function comments(source: ts.SourceFile): Comment[] {
  const found = new Map<number, Comment>();
  const visit = (node: ts.Node): void => {
    const children = node.getChildren(source);
    if (children.length) {
      children.forEach(visit);
    } else if (node.kind !== ts.SyntaxKind.JsxText) {
      for (const range of [
        ...(ts.getLeadingCommentRanges(source.text, node.pos) ?? []),
        ...(ts.getTrailingCommentRanges(source.text, node.pos) ?? []),
      ]) found.set(range.pos, range);
    }
  };
  visit(source);
  for (const range of ts.getLeadingCommentRanges(source.text, source.endOfFileToken.pos) ?? []) found.set(range.pos, range);
  return [...found.values()].sort((left, right) => left.pos - right.pos);
}

function tags(source: ts.SourceFile, range: Comment): Tag[] {
  const block = range.kind === ts.SyntaxKind.MultiLineCommentTrivia;
  const text = source.text.slice(range.pos + 2, range.end - (block ? 2 : 0));
  const result: Tag[] = [];
  let offset = range.pos + 2;
  let entity: Tag | undefined;
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const content = raw.replace(/^\s*\*?\s*/, '');
    if (entity) {
      if (content.trim() === '@arch end') { result.push(entity); entity = undefined; }
      else entity.payload += `\n${content}`;
    } else if (/^@arch(?:\s|$)/.test(content)) {
      const line = source.getLineAndCharacterOfPosition(offset + raw.indexOf('@arch')).line + 1;
      const structured = /^@arch\s+(entity|request|response|categories)(?:\s+(.*))?$/.exec(content.trimEnd());
      if (structured) {
        const [, verb, payload = ''] = structured;
        const entry = { verb, arguments: [], line, payload };
        if (['entity', 'request', 'response'].includes(verb) && block && (!payload || !payload.trimEnd().endsWith('}'))) entity = entry;
        else result.push(entry);
      } else {
        const separator = content.indexOf(' -- ');
        const command = separator < 0 ? content : content.slice(0, separator);
        const [prefix, verb, ...arguments_] = command.trim().split(/\s+/);
        const description = separator < 0 ? undefined : content.slice(separator + 4).trim();
        if (!verb || prefix !== '@arch') fail(source.fileName, line, 'Missing @arch verb');
        if (separator >= 0 && !description) fail(source.fileName, line, 'Empty description');
        result.push({ verb, arguments: arguments_, line, ...(description ? { description } : {}) });
      }
    }
    offset += raw.length;
    if (source.text.slice(offset, offset + 2) === '\r\n') offset += 2;
    else if (/[\r\n]/.test(source.text[offset] ?? '')) offset += 1;
  }
  if (entity) fail(source.fileName, entity.line, `Invalid ${entity.verb}: multiline JSON requires @arch end in the same comment`);
  return result;
}

function json(tag: Tag, path: string): unknown {
  const text = tag.payload ?? '';
  const counter = new LineCounter();
  const issue = parseDocument(text, { uniqueKeys: true, schema: 'json', lineCounter: counter }).errors[0];
  const invalid = (line: number) => fail(path, line, `Invalid ${tag.verb} JSON; use strict JSON with unique keys`);
  if (issue) invalid(tag.line + counter.linePos(issue.pos[0]).line - 1);
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const position = error instanceof Error ? /\bposition (\d+)/.exec(error.message)?.[1] : undefined;
    return invalid(position === undefined ? tag.line : tag.line + text.slice(0, Number(position)).split('\n').length - 1);
  }
}

function list(value: unknown, maximum: number, path: string, tag: Tag): string[] {
  if (!Array.isArray(value) || !value.length || value.length > maximum || new Set(value).size !== value.length ||
      value.some(item => typeof item !== 'string' || !item.trim() || item.length > 200)) {
    fail(path, tag.line, `Expected 1-${maximum} unique nonempty strings for ${tag.verb}`);
  }
  return value;
}

function message(tag: Tag, path: string): NonNullable<Operation['request']> {
  const value = json(tag, path);
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, tag.line, 'Expected a message object with type');
  const allowed = ['type', 'format', 'schemaFields', 'selectedFields', 'usedFields'];
  const fields = value as Record<string, unknown>;
  if (Object.keys(fields).some(key => !allowed.includes(key)) || typeof fields.type !== 'string' || !fields.type.trim() ||
      ('format' in fields && (typeof fields.format !== 'string' || !fields.format.trim()))) fail(path, tag.line, 'Invalid message keys or type/format');
  for (const key of allowed.slice(2)) if (Object.hasOwn(fields, key)) list(fields[key], 100, path, tag);
  return fields as NonNullable<Operation['request']>;
}

function nativeEntity(native: unknown, config: RepoConfig, source: { path: string; line: number }, comment: boolean) {
  const inline = structuredClone(native) as CatalogEntity;
  if (!inline || typeof inline !== 'object' || !inline.metadata?.name || typeof inline.metadata.name !== 'string' ||
      typeof inline.spec?.owner !== 'string' || (comment && !['API', 'Resource', 'System'].includes(inline.kind))) {
    throw new Error('Expected a native API, Resource or System with metadata and spec');
  }
  if (comment && ('definitionFile' in inline.spec)) throw new Error('Use an inline definition or configure definitionFile explicitly');
  const namespace = (inline.metadata.namespace ?? config.namespace).toLowerCase();
  inline.metadata.namespace = namespace;
  inline.metadata.name = inline.metadata.name.toLowerCase();
  inline.spec.owner = reference(inline.spec.owner, 'group', namespace);
  if (inline.spec.system) inline.spec.system = reference(inline.spec.system, 'system', namespace);
  if (inline.spec.subcomponentOf) inline.spec.subcomponentOf = reference(inline.spec.subcomponentOf, 'component', namespace);
  for (const field of ['dependsOn', 'providesApis', 'consumesApis'] as const) if (inline.spec[field]) {
    inline.spec[field] = inline.spec[field].map(target => reference(target, field === 'dependsOn' ? 'component' : 'api', namespace, field === 'dependsOn'));
  }
  if (inline.spec.architecture?.provenance && inline.spec.architecture.provenance !== 'declared') throw new Error('Inline entities cannot promote inferred or curated provenance');
  inline.spec.architecture = { ...inline.spec.architecture, version: '0.1', provenance: 'declared', source };
  return inline;
}

export function extractFile(input: SourceInput, config: RepoConfig): CatalogEntity[] {
  const extension = scriptPattern.exec(input.path)?.[1]?.toLowerCase();
  if (!extension) throw new Error(`Unsupported source language: ${input.path}`);
  const scriptKind = extension === 'tsx' ? ts.ScriptKind.TSX : extension === 'jsx' ? ts.ScriptKind.JSX :
    ['js', 'mjs', 'cjs'].includes(extension) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(input.path, input.text, ts.ScriptTarget.Latest, true, scriptKind);
  const options: ts.CompilerOptions = { noEmit: true, noLib: true, noResolve: true, types: [], allowJs: true, jsx: ts.JsxEmit.Preserve };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = fileName => fileName === input.path ? source : undefined;
  host.readFile = fileName => fileName === input.path ? input.text : undefined;
  host.fileExists = fileName => fileName === input.path;
  const diagnostics = ts.createProgram([input.path], options, host).getSyntacticDiagnostics(source);
  if (diagnostics.length) {
    const diagnostic = diagnostics[0];
    const line = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
    fail(input.path, line, `Invalid source syntax: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
  }
  const groups: Tag[][] = [];
  let current: Tag[] = [];
  let previousEnd = -1;
  for (const range of comments(source)) {
    if (previousEnd >= 0 && input.text.slice(previousEnd, range.pos).trim()) {
      if (current.length) groups.push(current);
      current = [];
    }
    const extracted = tags(source, range);
    if (range.kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      if (current.length) groups.push(current);
      current = [];
      if (extracted.length) groups.push(extracted);
    } else current.push(...extracted);
    previousEnd = range.end;
  }
  if (current.length) groups.push(current);
  return groups.map(group => {
    const declaration = group[0];
    if (declaration.verb === 'entity') {
      if (group.length !== 1) fail(input.path, group[1].line, 'A native entity must have its own comment block');
      const value = json(declaration, input.path);
      try { return anchorNested(nativeEntity(value, config, { path: input.path, line: declaration.line }, true), input.path, sourceLocations(declaration.payload ?? '', declaration.line)); }
      catch { fail(input.path, declaration.line, 'Invalid native entity; use a complete API, Resource or System with an inline definition where required'); }
    }
    if (declaration.verb !== 'component') fail(input.path, declaration.line, 'A block must start with @arch component');
    if (declaration.arguments.length !== 2 || !declaration.description) {
      fail(input.path, declaration.line, 'Expected component <name> <type> -- <description>');
    }
    const [name, type] = declaration.arguments;
    const entity: CatalogEntity = {
      apiVersion: 'backstage.io/v1alpha1', kind: 'Component',
      metadata: { name: name.toLowerCase(), namespace: config.namespace, description: declaration.description },
      spec: {
        type, ...config.defaults,
        architecture: {
          version: '0.1', provenance: 'declared', source: { path: input.path, line: declaration.line },
          interactions: [],
        },
      },
    };
    const metadata = new Set<string>();
    const relations = new Set<string>();
    let interaction: Interaction | undefined;
    let operation: Operation | undefined;
    for (const tag of group.slice(1)) {
      if (detailTags.has(tag.verb)) {
        if (tag.verb === 'categories') {
          if (!interaction || !['reads', 'writes'].includes(interaction.type) || interaction.dataCategories) fail(input.path, tag.line, 'categories belongs once to the current reads or writes');
          interaction.dataCategories = list(json(tag, input.path), 24, input.path, tag);
        } else if (tag.verb === 'operation') {
          if (!interaction || interaction.type !== 'calls' || tag.arguments.length !== 1 || tag.description) fail(input.path, tag.line, 'Expected operation <name> after calls');
          const name = tag.arguments[0];
          const operations = interaction.operations ??= [];
          if (operations.length >= 32 || operations.some(entry => entry.name === name)) fail(input.path, tag.line, 'Duplicate operation or more than 32 operations');
          operation = { name, source: { path: input.path, line: tag.line } };
          operations.push(operation);
        } else {
          if (!operation) fail(input.path, tag.line, 'A message belongs to the current operation');
          const direction = tag.verb as 'request' | 'response';
          if (operation[direction]) fail(input.path, tag.line, 'Repeated operation direction');
          operation[direction] = message(tag, input.path);
        }
        continue;
      }
      interaction = operation = undefined;
      if (tag.verb === 'noSystem') {
        if (metadata.has('system') || tag.description || tag.arguments.length) fail(input.path, tag.line, 'Expected noSystem without arguments and without system');
        Reflect.deleteProperty(entity.spec, 'system');
        metadata.add('system');
        continue;
      }
      if (tag.verb === 'external') {
        if (metadata.has(tag.verb) || tag.description || tag.arguments.join(' ') !== 'true') fail(input.path, tag.line, 'Expected external true once');
        entity.spec.architecture.external = true;
        metadata.add(tag.verb);
        continue;
      }
      if (tag.verb === 'component') fail(input.path, tag.line, 'Repeated component declaration in one block');
      const defaultKind = metadataKinds.get(tag.verb) ?? relationKinds.get(tag.verb);
      if (defaultKind === undefined) fail(input.path, tag.line, `Unknown @arch verb: ${tag.verb}`);
      if (tag.arguments.length !== 1) fail(input.path, tag.line, `Expected one target for ${tag.verb}`);
      let target: string;
      try {
        target = reference(tag.arguments[0], defaultKind, config.namespace, ['dependsOn', 'nativeDependsOn'].includes(tag.verb));
      } catch (error) {
        fail(input.path, tag.line, error instanceof Error ? error.message : 'Invalid reference');
      }
      if (metadataKinds.has(tag.verb)) {
        if (metadata.has(tag.verb)) fail(input.path, tag.line, `Repeated metadata tag: ${tag.verb}`);
        if (tag.description) fail(input.path, tag.line, `Description is not supported for ${tag.verb}`);
        metadata.add(tag.verb);
        if (tag.verb === 'partOf') entity.spec.subcomponentOf = target;
        else if (tag.verb === 'owner') entity.spec.owner = target;
        else entity.spec.system = target;
        continue;
      }
      const key = `${tag.verb}:${target}`;
      if (relations.has(key)) fail(input.path, tag.line, `Repeated relation: ${tag.verb} ${target}`);
      relations.add(key);
      if (['provides', 'nativeDependsOn'].includes(tag.verb) && tag.description) {
        fail(input.path, tag.line, tag.verb === 'provides' ? 'Describe provided APIs in their config entity, not the provides tag' : 'Description is not supported for nativeDependsOn');
      }
      const field = tag.verb === 'provides' || tag.verb === 'publishes' ? 'providesApis' :
        tag.verb === 'calls' || tag.verb === 'subscribes' ? 'consumesApis' :
          tag.verb === 'hosts' ? undefined : 'dependsOn';
      if (field) entity.spec[field] = [...new Set([...(entity.spec[field] ?? []), target])];
      if (!['provides', 'nativeDependsOn'].includes(tag.verb)) {
        const interactionType = relationTypes.get(tag.verb);
        if (!interactionType) fail(input.path, tag.line, 'Unsupported interaction');
        interaction = {
          type: interactionType, target, provenance: 'declared',
          source: { path: input.path, line: tag.line },
          ...(tag.description ? { description: tag.description } : {}),
        };
        entity.spec.architecture.interactions?.push(interaction);
      }
    }
    return entity;
  });
}

export async function extractCatalog(inputs: readonly SourceInput[], configuration: unknown, configPath = 'arch.config.yaml', locate: Locate | undefined = configLocations.get(configuration as RepoConfig)): Promise<CatalogEntity[]> {
  const config = await validateConfig(configuration);
  const entities = inputs.flatMap(input => extractFile(input, config));
  for (const [index, native] of (config.entities ?? []).entries()) {
    const entity = nativeEntity(native, config, { path: configPath, line: locate?.('entities', index, 'metadata', 'name') ?? locate?.('entities', index) ?? 1 }, false);
    entities.push(locate ? anchorNested(entity, configPath, (...segments) => locate('entities', index, ...segments)) : entity);
  }
  const seen = new Set<string>();
  for (const entity of entities) {
    const ref = stringifyEntityRef(entity);
    const { path, line } = entity.spec.architecture.source;
    if (seen.has(ref)) fail(path, line, `Duplicate entity: ${ref}`);
    seen.add(ref);
  }
  const application = entities.find(entity => stringifyEntityRef(entity) === config.application);
  if (!application || application.kind !== 'Component') throw new Error(`Application declaration not found: ${config.application}`);
  for (const [index, target] of (config.uses ?? []).entries()) {
    application.spec.dependsOn = [...new Set([...(application.spec.dependsOn ?? []), target])];
    application.spec.architecture.interactions ??= [];
    if (!application.spec.architecture.interactions.some(interaction => interaction.type === 'uses' && interaction.target === target)) {
      application.spec.architecture.interactions.push({ type: 'uses', target, provenance: 'declared', source: { path: configPath, line: locate?.('uses', index) ?? 1 } });
    }
  }
  for (const entity of entities) {
    for (const field of ['dependsOn', 'providesApis', 'consumesApis'] as const) entity.spec[field]?.sort();
    entity.spec.architecture.interactions?.sort((left, right) => `${left.type}:${left.target}`.localeCompare(`${right.type}:${right.target}`, 'en'));
  }
  return (await mergeCatalogs([entities])).entities;
}

export async function extractRepository(root: string, configuration: unknown, configPath = 'arch.config.yaml'): Promise<CatalogEntity[]> {
  const config = await validateConfig(configuration);
  return extractCatalog(await collectRepositorySources(root, config, configPath), config, configPath, configLocations.get(configuration as RepoConfig));
}

export async function collectRepositorySources(root: string, config: RepoConfig, configPath: string): Promise<SourceInput[]> {
  const directory = await realpath(root);
  if (!(await lstat(directory)).isDirectory()) throw new Error('Repository root must be a directory');
  const inputs: SourceInput[] = [];
  const selected = new Set<string>();
  const exclude = [
    '**/node_modules/**', '**/.git/**', '**/dist/**', '**/coverage/**',
    config.output, configPath, ...(config.exclude ?? []),
  ];
  for await (const path of glob(config.include, { cwd: directory, exclude })) {
    if (selected.has(path) || !scriptPattern.test(path)) continue;
    selected.add(path);
    const candidate = resolve(directory, path);
    const details = await lstat(candidate);
    if (details.isSymbolicLink()) throw new Error(`Source symlink is not allowed: ${path}`);
    if (!details.isFile()) continue;
    const resolved = await realpath(candidate);
    const relativePath = relative(directory, resolved);
    if (isAbsolute(relativePath) || relativePath === '..' || relativePath.startsWith('../')) {
      throw new Error(`Source is outside the repository: ${path}`);
    }
    if (candidate !== resolved) throw new Error(`Source path traverses a symlink: ${path}`);
    if (details.size > 2 * 1024 * 1024) throw new Error(`Source exceeds 2 MiB: ${path}`);
    if (inputs.length >= 10000) throw new Error('Source scan exceeds 10000 files');
    const handle = await open(candidate, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const text = await handle.readFile('utf8');
      if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error(`Source exceeds 2 MiB: ${path}`);
      inputs.push({ path: path.replaceAll('\\', '/'), text });
    } finally {
      await handle.close();
    }
  }
  return inputs.sort((left, right) => left.path.localeCompare(right.path, 'en'));
}