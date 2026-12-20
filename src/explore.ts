import { stringifyEntityRef } from '@backstage/catalog-model';
import { mergeCatalogs, type ArchitectureEdge, type CatalogEntity } from './catalog.ts';
import { renderMermaid, type MermaidEdge } from './graph.ts';

function text(value: string): string {
  return value.replace(/[&<>\\`*_{}\[\]()#+.!|~]/gu, character => `&#${character.codePointAt(0)};`).replace(/\s+/gu, ' ');
}

export async function buildExplorer(inputs: readonly unknown[]) {
  const { entities, edges, contracts } = await mergeCatalogs(inputs);
  const byRef = new Map(entities.map(entity => [stringifyEntityRef(entity), entity]));
  const components = entities.filter(entity => entity.kind === 'Component');
  const sections = new Map(components.map((entity, index) => [stringifyEntityRef(entity), index + 1]));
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
  const overview = new Map<string, MermaidEdge & { declarations: ArchitectureEdge[] }>();
  for (const edge of edges) {
    const source = rootByRef.get(edge.source);
    if (!source) continue;
    const targets = edge.type === 'hosts' ? [edge.target] : edge.type === 'calls' || edge.type === 'consumes'
      ? contractByRef.get(edge.target)?.providers ?? [] : [];
    for (const provider of targets) {
      const target = rootByRef.get(provider);
      if (!target || source === target) continue;
      const type = edge.type === 'hosts'
        ? (source === edge.source && target === edge.target ? 'hosts' : 'hosts (summary)')
        : `via ${edge.target}`;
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

export async function catalogToMarkdown(inputs: readonly unknown[]): Promise<string> {
  const { byRef, sections, childrenByParent, roots, incident, contractByRef, rootEntities, overview } = await buildExplorer(inputs);
  const link = (reference: string) => sections.has(reference)
    ? `[${text(reference)}](#component-${sections.get(reference)})`
    : text(reference);
  const lines = ['# Architecture Explorer', '', '## Overview', '', 'Top-level components. Open a component to see its immediate children and declared relationships.', ''];
  for (const root of roots) lines.push(`- ${link(root)}`);
  if (roots.length) lines.push('', 'API arrows summarize declared consumer/provider bindings across components, not direct calls by the top-level components.', '',
    '```mermaid', renderMermaid(rootEntities, overview, []).trimEnd(), '```');
  else lines.push('No components in this catalog.');

  for (const [reference, section] of sections) {
    const entity = byRef.get(reference)!;
    const children = childrenByParent.get(reference) ?? [];
    const local = new Set([reference, ...children]);
    const related = [...new Set([...local].flatMap(member => incident.get(member) ?? []))].filter(edge =>
      edge.type !== 'part-of' || (local.has(edge.source) && local.has(edge.target)));
    const visible = new Set([...local, ...related.flatMap(edge => [edge.source, edge.target])]);
    const visibleEntities = new Map<string, CatalogEntity>();
    const unresolved: string[] = [];
    for (const member of [...visible].sort()) {
      const entry = byRef.get(member);
      if (entry) visibleEntities.set(member, entry);
      else unresolved.push(member);
    }
    const parent = entity.spec.subcomponentOf;
    const navigation = `[Overview](#overview)${parent ? ` | Parent: ${link(parent)}${byRef.has(parent) ? '' : ' (unresolved)'}` : ''}`;
    lines.push('', `## Component ${section}`, '', `**${text(reference)}**`, '',
      navigation, '',
      text(entity.metadata.description ?? ''), '',
      `Declared at: ${text(entity.spec.architecture.source.path)}:${entity.spec.architecture.source.line}`, '', '### Inside', '');
    if (children.length) for (const child of children) lines.push(`- ${link(child)}`);
    else lines.push('No declared children.');
    lines.push('', '```mermaid', renderMermaid(visibleEntities, related, unresolved).trimEnd(), '```', '', '### Connections', '');
    for (const edge of related) {
      if (edge.type === 'part-of') continue;
      const contract = contractByRef.get(edge.target);
      const providers = contract?.providers.filter(provider => provider !== edge.source) ?? [];
      const consumers = edge.type === 'provides' ? contract?.consumers ?? [] : [];
      const context = [
        ...(providers.length ? [`providers: ${providers.map(link).join(', ')}`] : []),
        ...(consumers.length ? [`consumers: ${consumers.map(link).join(', ')}`] : []),
        ...(!byRef.has(edge.target) ? ['unresolved'] : contract?.status === 'missing-provider' ? ['provider not declared'] : []),
      ];
      lines.push(`- ${link(edge.source)} **${text(edge.type)}** ${link(edge.target)}${context.length ? ` (${context.join('; ')})` : ''}${edge.description ? `: ${text(edge.description)}` : ''}`);
    }
    if (!related.some(edge => edge.type !== 'part-of')) lines.push('No connections declared for this level.');
  }
  return `${lines.join('\n')}\n`;
}