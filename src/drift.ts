import { stringifyEntityRef } from '@backstage/catalog-model';
import { mergeCatalogs, type ArchitectureEdge } from './catalog.ts';
import { validateEvidence, type RuntimeEvidence, type RuntimeObservation } from './evidence.ts';

type UnresolvedReason = 'missing-source' | 'missing-target' | 'unknown-source' | 'unknown-target' | 'unsupported-api';

export type DriftFinding =
  | { status: 'confirmed'; observation: RuntimeObservation; declaration: ArchitectureEdge }
  | { status: 'undeclared'; observation: RuntimeObservation }
  | { status: 'unresolved'; observation: RuntimeObservation; reasons: UnresolvedReason[] }
  | { status: 'not_observed'; declaration: ArchitectureEdge };

export type DriftReport = Pick<RuntimeEvidence, 'provenance' | 'coveredCallers'> & {
  findings: DriftFinding[];
};

function callKey(source: string, target: string): string {
  return JSON.stringify([source, target]);
}

export async function analyzeDrift(catalogs: readonly unknown[], input: unknown): Promise<DriftReport> {
  const { provenance, coveredCallers, observations } = validateEvidence(input);
  const { entities, edges } = await mergeCatalogs(catalogs);
  const byRef = new Map(entities.map(entity => [stringifyEntityRef(entity), entity]));
  const declaredCalls = new Map(edges.filter(edge => edge.type === 'calls')
    .map(edge => [callKey(edge.source, edge.target), edge]));
  const coverage = new Set(coveredCallers);
  const confirmed = new Set<ArchitectureEdge>();
  const callersWithUnmappedTargets = new Set<string>();
  const targetsWithUnmappedCallers = new Set<string>();
  let hasUnmappedCall = false;
  const findings: DriftFinding[] = [];

  observations.sort((left, right) => left.id.localeCompare(right.id, 'en'));
  for (const observation of observations) {
    const { source, target } = observation;
    const api = target ? byRef.get(target) : undefined;
    const reasons: UnresolvedReason[] = [];
    if (!source) reasons.push('missing-source');
    else if (!byRef.has(source)) reasons.push('unknown-source');
    if (!target) reasons.push('missing-target');
    else if (!api) reasons.push('unknown-target');
    else if (api.spec.type === 'asyncapi') reasons.push('unsupported-api');

    if (!source || !target || reasons.length > 0) {
      if (source && !target) callersWithUnmappedTargets.add(source);
      if (target && !source) targetsWithUnmappedCallers.add(target);
      if (!source && !target) hasUnmappedCall = true;
      findings.push({ status: 'unresolved', observation, reasons });
      continue;
    }

    const declaration = declaredCalls.get(callKey(source, target));
    if (declaration) {
      confirmed.add(declaration);
      findings.push({ status: 'confirmed', observation, declaration });
    } else {
      findings.push({ status: 'undeclared', observation });
    }
  }

  for (const declaration of declaredCalls.values()) {
    const { source, target } = declaration;
    if (coverage.has(source) && byRef.has(target) && !confirmed.has(declaration) &&
      !hasUnmappedCall && !callersWithUnmappedTargets.has(source) && !targetsWithUnmappedCallers.has(target)) {
      findings.push({ status: 'not_observed', declaration });
    }
  }
  return { provenance, coveredCallers: coveredCallers.sort(), findings };
}
