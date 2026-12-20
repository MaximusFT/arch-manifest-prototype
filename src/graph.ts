import { stringifyEntityRef } from '@backstage/catalog-model';
import { mergeCatalogs, type CatalogEntity } from './catalog.ts';

export type MermaidEdge = { source: string; target: string; type: string };

function label(text: string): string {
  return text.replace(/[^a-zA-Z0-9 .:/_()-]/gu, character => `&#${character.codePointAt(0)};`);
}

export async function catalogToMermaid(inputs: readonly unknown[]): Promise<string> {
  const model = await mergeCatalogs(inputs);
  return renderMermaid(new Map(model.entities.map(entity => [stringifyEntityRef(entity), entity])), model.edges, model.unresolved, true);
}

export function renderMermaid(
  entities: ReadonlyMap<string, CatalogEntity>, edges: readonly MermaidEdge[], unresolved: readonly string[], showSystems = false,
): string {
  const references = [...new Set([...entities.keys(), ...unresolved])].sort();
  const ids = new Map(references.map((reference, index) => [reference, `node${index}`]));
  const lines = ['flowchart LR'];
  for (const reference of references) {
    const entity = entities.get(reference);
    const text = entity ? `${entity.metadata.name} (${entity.spec.type ?? entity.kind.toLowerCase()})` : `${reference} (unresolved)`;
    lines.push(`  ${ids.get(reference)}["${label(text)}"]`);
  }
  for (const edge of edges) {
    lines.push(`  ${ids.get(edge.source)} -->|"${label(edge.type)}"| ${ids.get(edge.target)}`);
  }
  if (showSystems) for (const [reference, entity] of entities) {
    const { system, subcomponentOf } = entity.spec;
    const parentSystem = subcomponentOf ? entities.get(subcomponentOf)?.spec.system : undefined;
    if (entity.kind === 'Component' && system && system !== parentSystem) {
      lines.push(`  ${ids.get(reference)} -.->|"in-system"| ${ids.get(system)}`);
    }
  }
  if (unresolved.length) {
    lines.push('  classDef unresolved stroke-dasharray: 4 4');
    lines.push(`  class ${unresolved.map(reference => ids.get(reference)).join(',')} unresolved`);
  }
  return `${lines.join('\n')}\n`;
}