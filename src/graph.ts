import { stringifyEntityRef } from '@backstage/catalog-model';
import { mergeCatalogs } from './catalog.ts';

function label(text: string): string {
  return text.replace(/[^a-zA-Z0-9 .:/_()-]/gu, character => `&#${character.codePointAt(0)};`);
}

export async function catalogToMermaid(inputs: readonly unknown[]): Promise<string> {
  const model = await mergeCatalogs(inputs);
  const entities = new Map(model.entities.map(entity => [stringifyEntityRef(entity), entity]));
  const references = [...new Set([...entities.keys(), ...model.unresolved])].sort();
  const ids = new Map(references.map((reference, index) => [reference, `node${index}`]));
  const lines = ['flowchart LR'];
  for (const reference of references) {
    const entity = entities.get(reference);
    const text = entity ? `${entity.metadata.name} (${entity.spec.type ?? entity.kind.toLowerCase()})` : `${reference} (unresolved)`;
    lines.push(`  ${ids.get(reference)}["${label(text)}"]`);
  }
  for (const edge of model.edges) {
    lines.push(`  ${ids.get(edge.source)} -->|"${label(edge.type)}"| ${ids.get(edge.target)}`);
  }
  if (model.unresolved.length) {
    lines.push('  classDef unresolved stroke-dasharray: 4 4');
    lines.push(`  class ${model.unresolved.map(reference => ids.get(reference)).join(',')} unresolved`);
  }
  return `${lines.join('\n')}\n`;
}