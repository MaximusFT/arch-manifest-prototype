import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import ts from 'typescript';
import { stringify } from 'yaml';
import { demo } from '../examples/crm/demo.mjs';

export function validateDemo(material, catalog) {
  const edges = [...catalog.edges.values()];
  const nodes = catalog.model.byRef;
  const scenario = id => catalog.scenarios.find(item => item.id === id);
  const require = (valid, label) => { if (!valid) throw new Error(`Cedar materials: ${label}`); };
  for (const { title, route } of [...material.questions, material.tierStory]) {
    if (route.journey) require(scenario(route.journey)?.steps[route.step], `${title}: unknown Journey step`);
    else {
      require(nodes.has(route.impact), `${title}: unknown Impact ref`);
      const direction = ['request', 'response'].find(key => route[key]);
      if (route.operation) require(edges.some(edge => edge.target === route.impact && edge.operations?.some(operation => operation.name === route.operation &&
        (!direction || ['usedFields', 'selectedFields', 'schemaFields'].some(key => operation[direction]?.[key]?.includes(route[direction]))))), `${title}: unknown operation or field`);
    }
  }
  for (const ref of material.map.flat()) require(nodes.has(ref), `unknown map entry ${ref}`);
  const steps = material.presentation.groups.flatMap(group => group.steps);
  const count = scenario(material.presentation.journey)?.steps.length;
  require(count && steps.length === count && steps.every((step, index) => step === index + 1), 'Business groups must cover every Technical step once, in order');
  for (const { page, root, blocks } of material.previews) {
    require(nodes.get(page)?.spec.type === 'page' && nodes.has(root), `${page}: unknown page or root`);
    for (const { ref } of blocks) require(nodes.get(ref)?.spec.subcomponentOf === page, `${ref}: not a block of ${page}`);
  }
  const firstStory = (material.sourceStories ?? material.stories)?.[0];
  require(firstStory && material.previews.some(preview => preview.blocks.some(block => block.ref === firstStory.ref)), 'tour source must match a preview block');
  return material;
}

export async function cedarDemo(snapshot, catalogId, sourceRoot, revisionInfo) {
  const { sourceStories, ...material } = validateDemo(demo, snapshot);
  const stories = [];
  if (sourceRoot) {
    const root = await realpath(sourceRoot);
    const allowlist = new Map([['src/discount-preview.ts', 'discountPreview'], ['src/customer-results.ts', 'selectFirstCustomer']]);
    for (const { file, symbol, id, title, ref, target, operation, direction, field, used, proof, note } of sourceStories) {
      const fail = () => { throw new Error(`Cedar source evidence does not match ${file}:${symbol}`); };
      const path = resolve(root, file);
      if (allowlist.get(file) !== symbol || await realpath(path) !== path || (await lstat(path)).size > 16384) fail();
      const text = await readFile(path, 'utf8');
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
      const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === symbol);
      const entity = snapshot.model.byRef.get(ref);
      const location = entity?.spec.architecture.source;
      const edge = [...snapshot.edges].find(([, item]) => item.source === ref && item.target === target && item.type === 'calls');
      const declared = edge?.[1].operations?.find(item => item.name === operation);
      const message = declared?.[direction];
      if (!fn || !fn.getText(source).includes(proof) || location?.path !== file || !message?.selectedFields?.includes(field) || JSON.stringify(message.usedFields) !== JSON.stringify(used)) {
        // A source-only research fixture may add field evidence; do not publish a stale story for it.
        if (revisionInfo?.storyMode === 'optional') continue;
        fail();
      }
      const lines = text.split(/\r?\n/);
      const end = lines.findIndex((line, index) => index >= location.line && /^\s*\*\/\s*$/.test(line));
      if (end < location.line || !lines[location.line - 1].includes(`@arch component ${ref.split('/').at(-1)} `)) fail();
      const line = source.getLineAndCharacterOfPosition(fn.getStart(source)).line + 1;
      stories.push({ id, title, ref, target, operation, direction, field, file, line, note,
        href: revisionInfo?.workingTree === false ? `${material.repository}/blob/${revisionInfo.revision}/examples/crm-source/workspace/${file}#L${line}` : undefined,
        code: fn.getText(source), annotation: lines.slice(location.line - 2, end + 1).join('\n'),
        yaml: stringify({ component: ref, interaction: entity.spec.architecture.interactions.find(item => item.target === target && item.type === 'calls') }), edge: edge[0] });
    }
  }
  return { ...material, catalogId, stories, catalogs: snapshot.inputs.map(({ file, repository }) => ({ file, repository })),
    counts: { repositories: snapshot.inputs.length, entities: snapshot.model.byRef.size, connections: snapshot.edges.size, contracts: snapshot.model.contractByRef.size, journeys: snapshot.scenarios.length } };
}