import type { ArchitectureEdge, CatalogEntity, ContractBinding } from './catalog.ts';

const nativeFields = {
  'depends-on': 'dependsOn', reads: 'dependsOn', writes: 'dependsOn',
  'shares-state': 'dependsOn', uses: 'dependsOn', calls: 'consumesApis',
  subscribes: 'consumesApis', publishes: 'providesApis',
} as const;

export function identity(entity: CatalogEntity): string {
  return `${entity.kind.toLowerCase()}:${entity.metadata.namespace}/${entity.metadata.name}`;
}

export function validateRelationships(entities: readonly CatalogEntity[]): void {
  const identities = new Set<string>();
  for (const entity of entities) {
    const reference = identity(entity);
    if (identities.has(reference)) throw new Error(`Duplicate entity: ${reference}`);
    identities.add(reference);
    if (entity.spec.subcomponentOf === reference) throw new Error(`Self-parent: ${reference}`);
    const interactions = new Set<string>();
    for (const interaction of entity.spec.architecture.interactions ?? []) {
      const key = `${interaction.type}:${interaction.target}`;
      if (interactions.has(key)) throw new Error(`Duplicate interaction: ${reference} ${key}`);
      interactions.add(key);
      const operations = interaction.operations ?? [];
      if (new Set(operations.map(operation => operation.name)).size !== operations.length) {
        throw new Error(`Duplicate operation name: ${reference} ${key}`);
      }
      if (interaction.type === 'hosts') continue;
      const field = nativeFields[interaction.type];
      if (!entity.spec[field]?.includes(interaction.target)) {
        throw new Error(`${reference}: ${interaction.type} ${interaction.target} requires spec.${field}`);
      }
    }
  }
  for (const entity of entities) {
    for (const reference of entity.spec.providesApis ?? []) {
      if (!identities.has(reference)) throw new Error(`${identity(entity)}: provided API needs a local definition: ${reference}`);
    }
  }
}

export function projectCatalogs(inputs: readonly CatalogEntity[][]) {
  const byRef = new Map<string, CatalogEntity>();
  for (const input of inputs) {
    for (const entity of input) {
      const reference = identity(entity);
      if (byRef.has(reference)) throw new Error(`Duplicate entity across catalogs: ${reference}`);
      byRef.set(reference, entity);
    }
  }
  const entities = [...byRef.values()].sort((left, right) => identity(left).localeCompare(identity(right), 'en'));
  const edges: ArchitectureEdge[] = [];
  const contracts = new Map<string, ContractBinding>();
  const referenced = new Set<string>();
  const protocols = new Map([['openapi', 'rest'], ['graphql', 'graphql'], ['grpc', 'grpc'], ['asyncapi', 'event']]);
  for (const entity of entities) {
    const source = identity(entity);
    const interactions = entity.spec.architecture.interactions ?? [];
    for (const interaction of interactions) {
      edges.push({
        source, target: interaction.target, type: interaction.type, provenance: interaction.provenance,
        sourceLocation: interaction.source ?? entity.spec.architecture.source,
        ...(interaction.description ? { description: interaction.description } : {}),
        ...(interaction.operations ? { operations: interaction.operations } : {}),
        ...(interaction.dataCategories ? { dataCategories: interaction.dataCategories } : {}),
      });
    }
    for (const [field, type] of [['dependsOn', 'depends-on'], ['consumesApis', 'consumes'], ['providesApis', 'provides']] as const) {
      for (const target of entity.spec[field] ?? []) {
        const explicit = interactions.some(interaction => interaction.target === target && interaction.type !== 'hosts' && nativeFields[interaction.type] === field);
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
        const binding: ContractBinding = contracts.get(api) ?? { api, providers: [], consumers: [], status: 'missing-api' };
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
    if (api?.spec.type === 'asyncapi' && edges.some(edge => edge.target === binding.api && edge.type === 'calls')) {
      throw new Error(`Synchronous call cannot target AsyncAPI: ${binding.api}`);
    }
  }
  edges.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right), 'en'));
  return { entities, edges, unresolved: [...referenced].filter(reference => !byRef.has(reference)).sort(),
    contracts: [...contracts.values()].sort((left, right) => left.api.localeCompare(right.api, 'en')) };
}

export function projectExplorer({ entities, edges, contracts }: ReturnType<typeof projectCatalogs>) {
  const byRef = new Map(entities.map(entity => [identity(entity), entity]));
  const components = entities.filter(entity => entity.kind === 'Component');
  const sections = new Map(components.map((entity, index) => [identity(entity), index + 1]));
  const childrenByParent = new Map<string, string[]>();
  const roots: string[] = [];
  for (const reference of sections.keys()) {
    const parent = byRef.get(reference)?.spec.subcomponentOf;
    if (parent && sections.has(parent)) {
      const children = childrenByParent.get(parent) ?? [];
      children.push(reference);
      childrenByParent.set(parent, children);
    } else roots.push(reference);
  }
  const incident = new Map<string, ArchitectureEdge[]>();
  for (const edge of edges) {
    for (const reference of new Set([edge.source, edge.target])) {
      const related = incident.get(reference) ?? [];
      related.push(edge);
      incident.set(reference, related);
    }
  }
  const contractByRef = new Map(contracts.map(contract => [contract.api, contract]));
  const rootByRef = new Map<string, string>();
  const rootEntities = new Map<string, CatalogEntity>();
  for (const root of roots) {
    rootEntities.set(root, byRef.get(root)!);
    const pending = [root];
    while (pending.length) {
      const member = pending.pop()!;
      rootByRef.set(member, root);
      pending.push(...(childrenByParent.get(member) ?? []));
    }
  }
  const overview = new Map<string, { source: string; target: string; type: string; declarations: ArchitectureEdge[] }>();
  for (const edge of edges) {
    const source = rootByRef.get(edge.source);
    if (!source) continue;
    const targets = edge.type === 'hosts' ? [edge.target] : edge.type === 'calls' || edge.type === 'consumes'
      ? contractByRef.get(edge.target)?.providers ?? [] : [];
    for (const provider of targets) {
      const target = rootByRef.get(provider);
      if (!target || source === target) continue;
      const type = edge.type === 'hosts' ? (source === edge.source && target === edge.target ? 'hosts' : 'hosts (summary)') : `via ${edge.target}`;
      const key = JSON.stringify([source, target, type]);
      const summary = overview.get(key) ?? { source, target, type, declarations: [] };
      summary.declarations.push(edge);
      if (edge.type !== 'hosts') {
        const provision = (incident.get(provider) ?? []).find(candidate => candidate.type === 'provides' && candidate.target === edge.target);
        if (provision) summary.declarations.push(provision);
      }
      overview.set(key, summary);
    }
  }
  return { byRef, sections, childrenByParent, roots, incident, contractByRef, rootEntities,
    overview: [...overview.values()].map(edge => ({ ...edge, declarations: [...new Set(edge.declarations)] })) };
}

export function viewerModel(model: ReturnType<typeof projectExplorer>, edgeId: (edge: ArchitectureEdge) => string) {
  return {
    usageAvailable: true,
    roots: model.roots,
    overview: model.overview.map(({ declarations, ...edge }) => ({ ...edge, evidenceIds: declarations.map(edgeId) })),
    nodes: [...model.byRef].map(([ref, entity]) => ({
      ref, name: entity.metadata.name, kind: entity.kind, type: entity.spec.type,
      description: entity.metadata.description, owner: entity.spec.owner, system: entity.spec.system,
      definition: entity.kind === 'API' ? entity.spec.definition : undefined,
      storagePolicy: entity.spec.architecture.storagePolicy,
      external: entity.spec.architecture.external,
      parent: entity.spec.subcomponentOf, source: entity.spec.architecture.source,
      children: model.childrenByParent.get(ref) ?? [],
    })),
    edges: [...new Set([...model.incident.values()].flat())].map(edge => ({ ...edge, id: edgeId(edge) })),
    contracts: [...model.contractByRef.values()],
  };
}
