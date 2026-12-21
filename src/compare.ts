import { identity, type projectCatalogs } from './projection.ts';
import type { ArchitectureEdge, CatalogEntity } from './catalog.ts';

type Equal = (left: unknown, right: unknown) => boolean;
type Changes<Value> = { added: Value[]; removed: Value[]; changed: { before: Value; after: Value }[] };

export function structuralEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  const entries = Object.entries(left);
  return entries.length === Object.keys(right).length && entries.every(([key, value]) =>
    Object.hasOwn(right, key) && structuralEqual(value, Reflect.get(right, key)));
}

function changes<Value>(before: Value[], after: Value[], key: (value: Value) => string, equal: Equal): Changes<Value> {
  const previous = new Map(before.map(value => [key(value), value]));
  const next = new Map(after.map(value => [key(value), value]));
  const result: Changes<Value> = { added: [], removed: [], changed: [] };
  for (const reference of [...new Set([...previous.keys(), ...next.keys()])].sort()) {
    const oldValue = previous.get(reference);
    const newValue = next.get(reference);
    if (oldValue === undefined && newValue !== undefined) result.added.push(newValue);
    else if (newValue === undefined && oldValue !== undefined) result.removed.push(oldValue);
    else if (oldValue !== undefined && newValue !== undefined && !equal(oldValue, newValue)) result.changed.push({ before: oldValue, after: newValue });
  }
  return result;
}

function entityContent(entity: CatalogEntity): CatalogEntity {
  const content = structuredClone(entity);
  Reflect.deleteProperty(content.spec.architecture, 'source');
  for (const interaction of content.spec.architecture.interactions ?? []) {
    delete interaction.source;
    for (const operation of interaction.operations ?? []) delete operation.source;
  }
  const policy = content.spec.architecture.storagePolicy;
  for (const rule of policy?.access ?? []) delete rule.source;
  if (policy?.retention) delete policy.retention.source;
  content.spec.architecture.interactions?.sort((left, right) => `${left.type}:${left.target}`.localeCompare(`${right.type}:${right.target}`, 'en'));
  for (const field of ['dependsOn', 'providesApis', 'consumesApis'] as const) content.spec[field]?.sort();
  if (content.metadata.annotations) {
    delete content.metadata.annotations['backstage.io/source-location'];
    if (!Object.keys(content.metadata.annotations).length) delete content.metadata.annotations;
  }
  return content;
}

export function edgeSourceOnly(before: ArchitectureEdge, after: ArchitectureEdge): boolean {
  const content = ({ operations, ...edge }: ArchitectureEdge) => {
    Reflect.deleteProperty(edge, 'sourceLocation');
    return { ...edge, operations: operations?.map(({ source: _source, ...operation }) => operation) };
  };
  return structuralEqual(content(before), content(after));
}

export function compareCatalogs(before: ReturnType<typeof projectCatalogs>, after: ReturnType<typeof projectCatalogs>, equal: Equal = structuralEqual) {
  const entities = changes(before.entities, after.entities, identity, equal);
  return {
    entities: {
      ...entities,
      changed: entities.changed.map(change => ({
        ...change, kind: equal(entityContent(change.before), entityContent(change.after)) ? 'source-only' as const : 'content' as const,
      })),
    },
    edges: changes(before.edges, after.edges, edge => JSON.stringify([edge.source, edge.type, edge.target]), equal),
    contracts: changes(before.contracts, after.contracts, binding => binding.api, equal),
    unresolved: { before: before.unresolved, after: after.unresolved },
  };
}
