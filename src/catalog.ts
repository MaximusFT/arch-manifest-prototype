import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { projectCatalogs, validateRelationships } from './projection.ts';
import { compareCatalogs } from './compare.ts';
import { Ajv } from 'ajv';
import {
  FieldFormatEntityPolicy,
  SchemaValidEntityPolicy,
  apiEntityV1alpha1Validator,
  componentEntityV1alpha1Validator,
  parseEntityRef,
  resourceEntityV1alpha1Validator,
  systemEntityV1alpha1Validator,
  type Entity,
} from '@backstage/catalog-model';

type SourceLocation = { path: string; line: number };
type Message = { type: string; format?: string; schemaFields?: string[]; selectedFields?: string[]; usedFields?: string[] };
type Operation = { name: string; request?: Message; response?: Message; source?: SourceLocation };
type Interaction = {
  type: 'depends-on' | 'calls' | 'publishes' | 'subscribes' | 'reads' | 'writes' | 'shares-state' | 'hosts' | 'uses';
  target: string;
  provenance: 'declared';
  description?: string;
  source?: SourceLocation;
  operations?: Operation[];
  dataCategories?: string[];
};
type Architecture = {
  version: '0.1';
  provenance: 'declared';
  source: SourceLocation;
  external?: boolean;
  storagePolicy?: {
    access?: { principal: string; action: 'read' | 'write'; effect: 'allow' | 'deny'; condition?: string; source?: SourceLocation }[];
    retention?: { mechanism: string; scope: string; durationDays?: number; source?: SourceLocation };
  };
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
  operations?: Operation[];
  dataCategories?: string[];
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
  for (const entity of entities) await validateNative(entity);
  validateRelationships(entities);
  return entities;
}

export async function mergeCatalogs(inputs: readonly unknown[]) {
  return projectCatalogs(await Promise.all(inputs.map(validateCatalog)));
}

export async function diffCatalogs(previous: unknown, next: unknown) {
  const before = await mergeCatalogs(Array.isArray(previous) && !previous.length ? [] : [previous]);
  const after = await mergeCatalogs(Array.isArray(next) && !next.length ? [] : [next]);
  return compareCatalogs(before, after, isDeepStrictEqual);
}