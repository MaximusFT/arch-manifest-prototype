const anchorTypes = new Set(['website', 'microfrontend', 'page']);
const backendTypes = new Set(['service', 'external-service']);
const administrative = new Set(['part-of', 'in-system']);
const clientTreeNode = node => node?.kind === 'Component' && !backendTypes.has(node.type);

export function frontendRoot(ref, nodes) {
  let root;
  const visited = new Set();
  for (let node = nodes.get(ref); clientTreeNode(node) && !visited.has(node.ref); node = nodes.get(node.parent)) {
    visited.add(node.ref);
    if (anchorTypes.has(node.type)) root = node.ref;
    if (node.type === 'website') break;
  }
  return root;
}

export function frontendRoots(nodes) {
  return [...nodes.values()].filter(node => node.kind === 'Component' && anchorTypes.has(node.type) && frontendRoot(node.ref, nodes) === node.ref)
    .sort((left, right) => Number(right.type === 'website') - Number(left.type === 'website') || left.ref.localeCompare(right.ref));
}

export function frontendTree(root, nodes, collapsed = new Set(), pageBoundary = false) {
  const rows = [];
  const visible = new Map();
  const pending = [{ ref: root, depth: 0 }];
  while (pending.length) {
    const { ref, depth, hiddenBy } = pending.pop();
    if (visible.has(ref)) continue;
    const node = nodes.get(ref);
    if (!clientTreeNode(node) || (pageBoundary && ref !== root && anchorTypes.has(node.type))) continue;
    const children = (node.children ?? []).filter(child => clientTreeNode(nodes.get(child))).sort();
    visible.set(ref, hiddenBy ?? ref);
    if (!hiddenBy) rows.push({ node, depth, branch: children.length > 0 });
    for (const child of children.toReversed()) pending.push({ ref: child, depth: depth + 1, hiddenBy: hiddenBy ?? (collapsed.has(ref) ? ref : undefined) });
  }
  return { rows, visible };
}

export function layerOf(edge, target) {
  if (['calls', 'consumes', 'subscribes', 'publishes', 'provides'].includes(edge.type)) return 'contracts';
  if (edge.type === 'hosts' || edge.type === 'part-of') return 'structure';
  if (target?.type === 'state' || target?.type === 'store' || target?.type === 'library' || edge.type === 'shares-state') return 'shared';
  return 'infrastructure';
}

export function projectFrontend(root, nodes, incident, collapsed, layer = 'all') {
  const { rows, visible } = frontendTree(root, nodes, collapsed);
  const members = new Set(rows.map(row => row.node.ref));
  const dependencies = new Map();
  const included = edge => layer === 'all' || ['structure', layer].includes(layerOf(edge, nodes.get(edge.target)));
  const add = (edge, source, target) => {
    if (!included(edge) || source === target) return;
    const key = JSON.stringify([source, target, edge.type]);
    const group = dependencies.get(key) ?? { source, target, type: edge.type, evidence: new Map() };
    group.evidence.set(edge.id, edge);
    dependencies.set(key, group);
    members.add(source);
    members.add(target);
  };
  for (const [ref, shown] of visible) {
    for (const edge of incident.get(ref) ?? []) {
      if (edge.source !== ref || edge.type === 'in-system') continue;
      const target = visible.get(edge.target) ?? edge.target;
      if (edge.type === 'part-of' && (shown !== ref || target !== edge.target || !visible.has(edge.target))) continue;
      add(edge, shown, target);
      if (included(edge) && ['calls', 'consumes', 'subscribes'].includes(edge.type)) {
        for (const provider of incident.get(edge.target) ?? []) {
          if (provider.target === edge.target && ['provides', 'publishes'].includes(provider.type)) add(provider, visible.get(provider.source) ?? provider.source, edge.target);
        }
      }
    }
  }
  const edges = [...dependencies].sort(([left], [right]) => left.localeCompare(right)).map(([, group]) => {
    const originals = [...group.evidence.values()].sort((left, right) => left.id.localeCompare(right.id));
    const [original] = originals;
    if (originals.length === 1 && group.source === original.source && group.target === original.target) return original;
    return { source: group.source, target: group.target, type: group.type, evidenceIds: originals.map(edge => edge.id) };
  });
  return { rows, visible, members: [...members], edges };
}

export function pageBlocks(ref, nodes, incident) {
  const { rows } = frontendTree(ref, nodes, new Set(), true);
  return rows.slice(1).map(({ node }) => ({
    node,
    edges: (incident.get(node.ref) ?? []).filter(edge => edge.source === node.ref && !administrative.has(edge.type)),
  }));
}