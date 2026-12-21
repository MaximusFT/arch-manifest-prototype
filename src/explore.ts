import { mergeCatalogs, type CatalogEntity } from './catalog.ts';
import { renderMermaid } from './graph.ts';
import { projectExplorer } from './projection.ts';

function text(value: string): string {
  return value.replace(/[&<>\\`*_{}\[\]()#+.!|~]/gu, character => `&#${character.codePointAt(0)};`).replace(/\s+/gu, ' ');
}

export async function buildExplorer(inputs: readonly unknown[]) {
  return projectExplorer(await mergeCatalogs(inputs));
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