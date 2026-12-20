import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Ajv } from 'ajv';
import {
  FieldFormatEntityPolicy,
  SchemaValidEntityPolicy,
  apiEntityV1alpha1Validator,
  componentEntityV1alpha1Validator,
  parseEntityRef,
  resourceEntityV1alpha1Validator,
  stringifyEntityRef,
  systemEntityV1alpha1Validator,
  type Entity,
} from '@backstage/catalog-model';

type SourceLocation = { path: string; line: number };
type Interaction = {
  type: 'depends-on' | 'calls' | 'publishes' | 'subscribes' | 'reads' | 'writes' | 'shares-state' | 'hosts' | 'uses';
  target: string;
  provenance: 'declared';
  description?: string;
  source?: SourceLocation;
};
type Architecture = {
  version: '0.1';
  provenance: 'declared';
  source: SourceLocation;
  external?: boolean;
  interactions?: Interaction[];
};
export type CatalogEntity = Entity & {
  spec: {
    owner: string;
    type?: string;
    system?: string;
    subcomponentOf?: string;
    dependsOn?: string[];
    providesApis?: string[];
    consumesApis?: string[];
    architecture: Architecture;
  };
};
export type RepoConfig = {
  version: '0.1';
  namespace: string;
  application: string;
  defaults: { system: string; owner: string; lifecycle: string };
  output: string;
  include: string[];
  exclude?: string[];
  uses?: string[];
  entities?: Entity[];
};
export type ArchitectureEdge = {
  source: string;
  target: string;
  type: string;
  provenance: 'declared';
  sourceLocation: SourceLocation;
  description?: string;
};
export type ContractBinding = {
  api: string;
  providers: string[];
  consumers: string[];
  protocol?: string;
  status: 'resolved' | 'missing-api' | 'missing-provider';
};

const ajv = new Ajv({ allErrors: true, strict: false });
const catalogShape = ajv.compile<CatalogEntity[]>(JSON.parse(
  readFileSync(new URL('../catalog.schema.json', import.meta.url), 'utf8'),
));
const configShape = ajv.compile<RepoConfig>(JSON.parse(
  readFileSync(new URL('../config.schema.json', import.meta.url), 'utf8'),
));
const validators = new Map<string, { check(data: unknown): Promise<boolean> }>([
  ['Component', componentEntityV1alpha1Validator],
  ['API', apiEntityV1alpha1Validator],
  ['Resource', resourceEntityV1alpha1Validator],
  ['System', systemEntityV1alpha1Validator],
]);
const envelopePolicy = new SchemaValidEntityPolicy();
const fieldPolicy = new FieldFormatEntityPolicy();
const nativeFields = {
  'depends-on': 'dependsOn', reads: 'dependsOn', writes: 'dependsOn',
  'shares-state': 'dependsOn', uses: 'dependsOn', calls: 'consumesApis',
  subscribes: 'consumesApis', publishes: 'providesApis',
} as const;

function canonicalRef(reference: string): string {
  return stringifyEntityRef(parseEntityRef(reference));
}

function identity(entity: Entity): string {
  return stringifyEntityRef(entity);
}

async function validateNative(entity: Entity): Promise<void> {
  const validator = validators.get(entity.kind);
  if (!validator || !(await validator.check(entity))) {
    throw new Error(`Unsupported entity kind/version: ${entity.kind}`);
  }
  await envelopePolicy.enforce(entity);
  await fieldPolicy.enforce(entity);
}

export async function validateConfig(input: unknown, readDefinition?: (path: string, output: string) => Promise<string>): Promise<RepoConfig> {
  if (!configShape(input)) {
    throw new Error(`Invalid configuration: ${ajv.errorsText(configShape.errors)}`);
  }
  if (parseEntityRef(input.application).namespace !== input.namespace) {
    throw new Error('Application must belong to the configured namespace');
  }
  const config = structuredClone(input);
  for (const entity of config.entities ?? []) {
    if (entity.spec && 'definitionFile' in entity.spec) {
      const file = entity.spec.definitionFile;
      if (entity.kind !== 'API' || 'definition' in entity.spec || typeof file !== 'string' ||
        !/^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(graphql|gql|yaml|yml|json)$/.test(file)) {
        throw new Error('API definitionFile requires a repository-relative contract file and no inline definition');
      }
      if (!readDefinition) throw new Error('API definitionFile requires repository-aware loading');
      const definition = await readDefinition(file, config.output);
      if (!definition.trim()) throw new Error(`Empty API definition file: ${file}`);
      entity.spec.definition = definition;
      delete entity.spec.definitionFile;
    }
    await validateNative(entity);
  }
  return config;
}

export async function validateCatalog(input: unknown): Promise<CatalogEntity[]> {
  if (!catalogShape(input)) {
    throw new Error(`Invalid catalog: ${ajv.errorsText(catalogShape.errors)}`);
  }
  const entities = structuredClone(input);
  const identities = new Set<string>();
  for (const entity of entities) {
    await validateNative(entity);
    const reference = identity(entity);
    if (identities.has(reference)) throw new Error(`Duplicate entity: ${reference}`);
    identities.add(reference);
    if (entity.spec.subcomponentOf === reference) throw new Error(`Self-parent: ${reference}`);
    const interactions = new Set<string>();
    for (const interaction of entity.spec.architecture.interactions ?? []) {
      const key = `${interaction.type}:${interaction.target}`;
      if (interactions.has(key)) throw new Error(`Duplicate interaction: ${reference} ${key}`);
      interactions.add(key);
      if (interaction.type === 'hosts') continue;
      const field = nativeFields[interaction.type];
      if (!entity.spec[field]?.includes(interaction.target)) {
        throw new Error(`${reference}: ${interaction.type} ${interaction.target} requires spec.${field}`);
      }
    }
  }
  for (const entity of entities) {
    for (const reference of entity.spec.providesApis ?? []) {
      if (!identities.has(reference)) {
        throw new Error(`${identity(entity)}: provided API needs a local definition: ${reference}`);
      }
    }
  }
  return entities;
}

export async function mergeCatalogs(inputs: readonly unknown[]): Promise<{
  entities: CatalogEntity[];
  edges: ArchitectureEdge[];
  unresolved: string[];
  contracts: ContractBinding[];
}> {
  const byRef = new Map<string, CatalogEntity>();
  for (const input of inputs) {
    for (const entity of await validateCatalog(input)) {
      const reference = identity(entity);
      if (byRef.has(reference)) throw new Error(`Duplicate entity across catalogs: ${reference}`);
      byRef.set(reference, entity);
    }
  }
  const entities = [...byRef.values()].sort((left, right) => identity(left).localeCompare(identity(right), 'en'));
  const edges: ArchitectureEdge[] = [];
  const contracts = new Map<string, ContractBinding>();
  const referenced = new Set<string>();
  const protocols = new Map([
    ['openapi', 'rest'], ['graphql', 'graphql'], ['grpc', 'grpc'], ['asyncapi', 'event'],
  ]);
  for (const entity of entities) {
    const source = identity(entity);
    const interactions = entity.spec.architecture.interactions ?? [];
    for (const interaction of interactions) {
      edges.push({
        source, target: interaction.target, type: interaction.type,
        provenance: interaction.provenance,
        sourceLocation: interaction.source ?? entity.spec.architecture.source,
        ...(interaction.description ? { description: interaction.description } : {}),
      });
    }
    for (const [field, type] of [
      ['dependsOn', 'depends-on'], ['consumesApis', 'consumes'], ['providesApis', 'provides'],
    ] as const) {
      for (const target of entity.spec[field] ?? []) {
        const explicit = interactions.some(interaction => interaction.target === target &&
          interaction.type !== 'hosts' && nativeFields[interaction.type] === field);
        if (!explicit) edges.push({ source, target, type, provenance: 'declared', sourceLocation: entity.spec.architecture.source });
      }
    }
    if (entity.spec.subcomponentOf) {
      edges.push({ source, target: entity.spec.subcomponentOf, type: 'part-of', provenance: 'declared', sourceLocation: entity.spec.architecture.source });
      let parent = entity.spec.subcomponentOf;
      const visited = new Set([source]);
      while (parent) {
        if (visited.has(parent)) throw new Error(`Containment cycle: ${source}`);
        visited.add(parent);
        parent = byRef.get(parent)?.spec.subcomponentOf ?? '';
      }
    }
    if (entity.spec.system) referenced.add(entity.spec.system);
    for (const [field, role] of [['providesApis', 'providers'], ['consumesApis', 'consumers']] as const) {
      for (const api of entity.spec[field] ?? []) {
        const binding = contracts.get(api) ?? { api, providers: [], consumers: [], status: 'missing-api' };
        binding[role].push(source);
        contracts.set(api, binding);
      }
    }
  }
  for (const edge of edges) referenced.add(edge.target);
  for (const binding of contracts.values()) {
    const api = byRef.get(binding.api);
    binding.status = !api ? 'missing-api' : binding.providers.length ? 'resolved' : 'missing-provider';
    const protocol = protocols.get(api?.spec.type ?? '');
    if (protocol) binding.protocol = protocol;
    binding.providers.sort();
    binding.consumers.sort();
    if (api?.spec.type && api.spec.type !== 'asyncapi' && edges.some(edge =>
      edge.target === binding.api && ['publishes', 'subscribes'].includes(edge.type))) {
      throw new Error(`Event interaction requires an AsyncAPI definition: ${binding.api}`);
    }
    if (api?.spec.type === 'asyncapi' && edges.some(edge =>
      edge.target === binding.api && edge.type === 'calls')) {
      throw new Error(`Synchronous call cannot target AsyncAPI: ${binding.api}`);
    }
  }
  edges.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right), 'en'));
  return {
    entities, edges,
    unresolved: [...referenced].filter(reference => !byRef.has(canonicalRef(reference))).sort(),
    contracts: [...contracts.values()].sort((left, right) => left.api.localeCompare(right.api, 'en')),
  };
}

type Changes<Value> = {
  added: Value[];
  removed: Value[];
  changed: { before: Value; after: Value }[];
};

function changes<Value>(before: Value[], after: Value[], key: (value: Value) => string): Changes<Value> {
  const previous = new Map(before.map(value => [key(value), value]));
  const next = new Map(after.map(value => [key(value), value]));
  const result: Changes<Value> = { added: [], removed: [], changed: [] };
  for (const reference of [...new Set([...previous.keys(), ...next.keys()])].sort()) {
    const oldValue = previous.get(reference);
    const newValue = next.get(reference);
    if (oldValue === undefined && newValue !== undefined) result.added.push(newValue);
    else if (newValue === undefined && oldValue !== undefined) result.removed.push(oldValue);
    else if (oldValue !== undefined && newValue !== undefined && !isDeepStrictEqual(oldValue, newValue)) {
      result.changed.push({ before: oldValue, after: newValue });
    }
  }
  return result;
}

function entityContent(entity: CatalogEntity): CatalogEntity {
  const content = structuredClone(entity);
  Reflect.deleteProperty(content.spec.architecture, 'source');
  for (const interaction of content.spec.architecture.interactions ?? []) delete interaction.source;
  content.spec.architecture.interactions?.sort((left, right) => `${left.type}:${left.target}`.localeCompare(`${right.type}:${right.target}`, 'en'));
  for (const field of ['dependsOn', 'providesApis', 'consumesApis'] as const) content.spec[field]?.sort();
  if (content.metadata.annotations) {
    delete content.metadata.annotations['backstage.io/source-location'];
    if (!Object.keys(content.metadata.annotations).length) delete content.metadata.annotations;
  }
  return content;
}

export async function diffCatalogs(previous: unknown, next: unknown): Promise<{
  entities: Omit<Changes<CatalogEntity>, 'changed'> & {
    changed: { before: CatalogEntity; after: CatalogEntity; kind: 'source-only' | 'content' }[];
  };
  edges: Changes<ArchitectureEdge>;
  contracts: Changes<ContractBinding>;
  unresolved: { before: string[]; after: string[] };
}> {
  const before = await mergeCatalogs(Array.isArray(previous) && !previous.length ? [] : [previous]);
  const after = await mergeCatalogs(Array.isArray(next) && !next.length ? [] : [next]);
  const entities = changes(before.entities, after.entities, identity);
  return {
    entities: {
      ...entities,
      changed: entities.changed.map(change => ({
        ...change, kind: isDeepStrictEqual(entityContent(change.before), entityContent(change.after)) ? 'source-only' : 'content',
      })),
    },
    edges: changes(before.edges, after.edges, edge => JSON.stringify([edge.source, edge.type, edge.target])),
    contracts: changes(before.contracts, after.contracts, binding => binding.api),
    unresolved: { before: before.unresolved, after: after.unresolved },
  };
}