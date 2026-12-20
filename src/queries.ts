import { Ajv } from 'ajv';
import type { ArchitectureEdge } from './catalog.ts';
import { edgeId, type Snapshot } from './snapshot.ts';

const boundedText = { type: 'string', minLength: 1, maxLength: 200 };
const pageSize = { type: 'integer', minimum: 1, maximum: 50 };
const schema = (properties: Record<string, object> = {}, required: string[] = []) => ({
  type: 'object', properties, required, additionalProperties: false,
});

export const queryTools = {
  get_snapshot: { description: 'Read the immutable snapshot identity, repositories, and available scenario IDs.', inputSchema: schema() },
  search_components: { description: 'Find components in the imported snapshot, including nested components.', inputSchema: schema({ query: boundedText, limit: pageSize, offset: { type: 'integer', minimum: 0, maximum: 10000 } }, ['query']) },
  inspect_component: { description: 'Inspect declared relationships, children, and source provenance for a component.', inputSchema: schema({ ref: boundedText, limit: pageSize }, ['ref']) },
  get_scenario: { description: 'Read a curated sequence of declared steps and their evidence, not an execution trace.', inputSchema: schema({ id: boundedText }, ['id']) },
  trace_path: { description: 'Find a bounded path through declared runtime relationships and resolved API bindings. This does not observe execution.', inputSchema: schema({ from: boundedText, to: boundedText, maxDepth: { type: 'integer', minimum: 1, maximum: 8 } }, ['from', 'to']) },
  run_checks: { description: 'Check completeness and explicit forbidden-edge rules in the snapshot. Missing imports alone are not a policy violation.', inputSchema: schema({ limit: pageSize }) },
} as const;

type ToolName = keyof typeof queryTools;
const ajv = new Ajv();
const validators = new Map(Object.entries(queryTools).map(([name, tool]) => [name, ajv.compile(tool.inputSchema)]));
type Arguments = { query?: string; ref?: string; id?: string; from?: string; to?: string; limit?: number; offset?: number; maxDepth?: number };

export function querySnapshot(snapshot: Snapshot, tool: string, input: unknown) {
  const validate = validators.get(tool);
  if (!validate || !validate(input)) throw new Error('Unknown snapshot tool or invalid arguments');
  const { query, ref, id, from, to, limit = 20, offset = 0, maxDepth = 5 } = input as Arguments;
  const { model, sourceByRef, edges } = snapshot;
  const evidence = (edge: ArchitectureEdge) => {
    const source = sourceByRef.get(edge.source);
    const id = edgeId(edge);
    return { id, ...edge, repository: source?.repository, revision: source?.revision, workingTree: source?.workingTree,
      consumerDetails: snapshot.details.get(id) };
  };
  const result = (value: object) => ({ snapshotId: snapshot.id, evidence: 'declared', ...value });
  switch (tool as ToolName) {
    case 'get_snapshot':
      return result({ repositories: snapshot.inputs, components: model.sections.size, scenarios: snapshot.scenarios.map(({ id, title, scope }) => ({ id, title, scope })) });
    case 'search_components': {
      const matches = [...model.sections.keys()].filter(candidate => candidate.toLowerCase().includes(query!.toLowerCase()));
      return result({ refs: matches.slice(offset, offset + limit), total: matches.length, nextOffset: offset + limit < matches.length ? offset + limit : null });
    }
    case 'inspect_component': {
      const entity = model.byRef.get(ref!);
      if (entity?.kind !== 'Component') throw new Error('Component is not present in this snapshot');
      const relationships = model.incident.get(ref!) ?? [];
      const children = model.childrenByParent.get(ref!) ?? [];
      return result({ ref, type: entity.spec.type, description: entity.metadata.description, owner: entity.spec.owner, parent: entity.spec.subcomponentOf,
        source: { ...sourceByRef.get(ref!), ...entity.spec.architecture.source }, children: children.slice(0, limit), totalChildren: children.length,
        relationships: relationships.slice(0, limit).map(evidence), totalRelationships: relationships.length });
    }
    case 'get_scenario': {
      const scenario = snapshot.scenarios.find(candidate => candidate.id === id);
      if (!scenario) throw new Error('Scenario is not present in this snapshot');
      return result({ ...scenario, steps: scenario.steps.map(step => ({ ...step, edge: evidence(edges.get(edgeId(step.edge))!) })) });
    }
    case 'run_checks': {
      const missing = new Set<string>();
      for (const edge of edges.values()) if (!model.byRef.has(edge.target)) missing.add(edge.target);
      for (const entity of model.byRef.values()) if (entity.spec.system && !model.byRef.has(entity.spec.system)) missing.add(entity.spec.system);
      const missingProviders = [...model.contractByRef.values()].filter(contract => contract.status === 'missing-provider' && contract.consumers.length);
      const findings = [...missing].sort().map(target => ({ status: 'unknown', rule: 'target-imported', target,
        edgeIds: (model.incident.get(target) ?? []).filter(edge => edge.target === target).slice(0, limit).map(edgeId) }));
      for (const { api } of missingProviders) findings.push({ status: 'unknown', rule: 'provider-imported', target: api,
        edgeIds: (model.incident.get(api) ?? []).filter(edge => edge.target === api).slice(0, limit).map(edgeId) });
      const rules = snapshot.rules.map(({ id, reason, forbid }) => {
        const prohibited = edges.get(edgeId(forbid));
        const status = prohibited ? 'fail' : model.byRef.has(forbid.source) && model.byRef.has(forbid.target) ? 'pass' : 'unknown';
        return { id, reason, forbid, status, ...(prohibited ? { edge: evidence(prohibited) } : {}) };
      });
      const status = rules.some(rule => rule.status === 'fail') ? 'fail' : findings.length || rules.some(rule => rule.status === 'unknown') ? 'unknown' : 'pass';
      return result({ status, total: findings.length, findings: findings.slice(0, limit), rules: rules.slice(0, limit) });
    }
    case 'trace_path': {
      if (!model.byRef.has(from!) || (!model.byRef.has(to!) && !model.incident.has(to!))) throw new Error('Path endpoint is not known in this snapshot');
      const queue = [{ ref: from!, steps: [] as { edgeId: string; from: string; to: string; via: string }[] }];
      const visited = new Set([from]);
      for (let index = 0; index < queue.length && index < 512; index++) {
        const current = queue[index];
        if (current.ref === to) return result({ status: model.byRef.has(to) ? 'found' : 'unknown', steps: current.steps });
        if (current.steps.length >= maxDepth) continue;
        for (const edge of model.incident.get(current.ref) ?? []) {
          const forward = edge.source === current.ref && ['calls', 'consumes', 'hosts', 'reads', 'writes'].includes(edge.type);
          const binding = edge.target === current.ref && edge.type === 'provides';
          const next = forward ? edge.target : binding ? edge.source : undefined;
          if (!next || visited.has(next) || queue.length >= 512) continue;
          visited.add(next);
          queue.push({ ref: next, steps: [...current.steps, { edgeId: edgeId(edge), from: current.ref, to: next, via: binding ? 'provider-binding' : edge.type }] });
        }
      }
      return result({ status: 'unknown', steps: [], reason: 'No path found within the imported snapshot and traversal limits' });
    }
  }
}