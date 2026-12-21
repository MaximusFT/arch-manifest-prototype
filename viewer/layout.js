export const nodeWidth = 182;
export const nodeHeight = 70;

// Keep consecutive declarations against the same target in the same frame.
// Neither their order nor the layout introduces a caller-to-caller edge.
export function journeyFrame(steps, index, byId) {
  const target = steps[index].edge.target;
  let first = index;
  let last = index;
  while (first && steps[first - 1].edge.target === target) first--;
  while (last + 1 < steps.length && steps[last + 1].edge.target === target) last++;
  const edges = [...new Set(steps.slice(first, last + 1).map(step => byId.get(step.edge.id)))];
  return { members: [...new Set([...edges.map(edge => edge.source), target])], edges };
}

export function layoutGraph(nodes, edges, vertical, focus, sink) {
  const outgoing = new Map(nodes.map(node => [node, []]));
  const incoming = new Map(nodes.map(node => [node, []]));
  for (const { source, target, type } of edges) {
    const [from, to] = type === 'part-of' ? [target, source] : [source, target];
    if (from !== to && outgoing.has(from) && outgoing.has(to)) {
      outgoing.get(from).push(to);
      incoming.get(to).push(from);
    }
  }
  const order = [...nodes].sort((first, second) => outgoing.get(second).length - outgoing.get(first).length || first.localeCompare(second, 'en'));
  if (order.includes(focus)) order.unshift(...order.splice(order.indexOf(focus), 1));
  const ranks = sink ? new Map(nodes.map(node => [node, node === sink && nodes.length > 1 ? 1 : 0])) : new Map();
  for (const first of order) {
    if (ranks.has(first)) continue;
    ranks.set(first, ranks.size ? 1 : 0);
    const queue = [first];
    for (const current of queue) {
      for (const next of outgoing.get(current)) {
        if (ranks.has(next)) continue;
        ranks.set(next, ranks.get(current) + 1);
        queue.push(next);
      }
    }
  }
  const bands = [];
  for (const node of nodes) (bands[ranks.get(node)] ??= []).push(node);
  const orderInBand = new Map();
  bands.forEach(band => {
    const scores = band.map(node => {
      const parents = incoming.get(node).filter(parent => orderInBand.has(parent));
      return { node, score: parents.length ? parents.reduce((sum, parent) => sum + orderInBand.get(parent), 0) / parents.length : 0 };
    }).sort((first, second) => first.score - second.score || first.node.localeCompare(second.node, 'en'));
    scores.forEach(({ node }, index) => { band[index] = node; orderInBand.set(node, index); });
  });
  const rows = vertical ? bands.flatMap(band => {
    const pairs = [];
    for (let index = 0; index < band.length; index += 2) pairs.push(band.slice(index, index + 2));
    return pairs;
  }) : bands;
  const majorGap = vertical ? 151 : 344;
  const minorGap = vertical ? 204 : 124;
  const majorSize = vertical ? nodeHeight : nodeWidth;
  const minorSize = vertical ? nodeWidth : nodeHeight;
  const majorExtent = majorSize + Math.max(0, rows.length - 1) * majorGap + 96;
  const minorExtent = minorSize + Math.max(0, ...rows.map(row => row.length - 1)) * minorGap + (vertical ? 66 : 110);
  const positions = new Map();
  rows.forEach((band, rank) => band.forEach((node, index) => {
    const major = 48 + rank * majorGap;
    const minor = (minorExtent - 34 - minorSize - (band.length - 1) * minorGap) / 2 + index * minorGap;
    positions.set(node, vertical ? { x: minor, y: major } : { x: major, y: minor });
  }));
  return { positions, width: vertical ? minorExtent : majorExtent, height: vertical ? majorExtent : minorExtent };
}

// Space the ends on each side of a card independently, in neighbour order.
// Shared stores then have distinct arrowheads for each reader and writer.
export function connectionPorts(layout, edges, vertical) {
  const groups = new Map();
  const ports = new Map();
  const major = vertical ? 'y' : 'x';
  const minor = vertical ? 'x' : 'y';
  for (const edge of edges) {
    const source = layout.positions.get(edge.source);
    const target = layout.positions.get(edge.target);
    const port = { start: 0, end: 0 };
    ports.set(edge, port);
    function register(ref, side, key, neighbour) {
      const id = `${ref}|${side}`;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ port, key, order: neighbour[minor] });
    }
    register(edge.source, source[major] <= target[major], 'start', target);
    register(edge.target, source !== target && source[major] >= target[major], 'end', source);
  }
  for (const group of groups.values()) {
    const spacing = Math.min(26, (vertical ? 132 : 48) / Math.max(1, group.length - 1));
    group.sort((a, b) => a.order - b.order).forEach(({ port, key }, index) => {
      port[key] = (index - (group.length - 1) / 2) * spacing;
    });
  }
  return ports;
}

export function routeEdge(layout, edge, vertical, index, offset = 0, endOffset = offset) {
  const start = layout.positions.get(edge.source);
  const end = layout.positions.get(edge.target);
  const major = point => vertical ? point.y : point.x;
  const minor = point => vertical ? point.x : point.y;
  const majorSize = vertical ? nodeHeight : nodeWidth;
  const minorSize = vertical ? nodeWidth : nodeHeight;
  const point = (primary, cross) => vertical ? `${cross},${primary}` : `${primary},${cross}`;
  const label = (primary, cross) => vertical ? { x: cross, y: primary } : { x: primary, y: cross };
  const crossStart = minor(start) + minorSize / 2 + offset;
  const crossEnd = minor(end) + minorSize / 2 + endOffset;
  const primaryStart = major(start) + majorSize;
  const primaryEnd = major(end) - 5;
  const middle = (primaryStart + primaryEnd) / 2;
  // Containment runs child -> parent. Use the gap between adjacent bands
  // instead of routing all these arrows along the bottom of the canvas.
  if (major(start) - major(end) === (vertical ? 151 : 344)) {
    const from = major(start);
    const to = major(end) + majorSize + 5;
    const bend = (from + to) / 2;
    return {
      path: `M${point(from, crossStart)} C${point(bend, crossStart)} ${point(bend, crossEnd)} ${point(to, crossEnd)}`,
      ...label(bend, (crossStart + crossEnd) / 2),
    };
  }
  if (vertical && primaryEnd - primaryStart > 151) {
    const lane = layout.width - 19;
    return {
      path: `M${point(primaryStart, crossStart)} C${point(primaryStart + 22, crossStart)} ${point(primaryStart + 22, lane)} ${point(primaryStart + 39, lane)} L${point(primaryEnd - 39, lane)} C${point(primaryEnd - 22, lane)} ${point(primaryEnd - 22, crossEnd)} ${point(primaryEnd, crossEnd)}`,
      ...label(middle, lane),
    };
  }
  if (primaryEnd > primaryStart) {
    return {
      path: `M${point(primaryStart, crossStart)} C${point(middle, crossStart)} ${point(middle, crossEnd)} ${point(primaryEnd, crossEnd)}`,
      ...label(middle, (crossStart + crossEnd) / 2),
    };
  }
  if (major(start) === major(end) && start !== end) {
    const bend = major(start) + majorSize + 25 + index % 3 * 7;
    return {
      path: `M${point(primaryStart, crossStart)} C${point(bend, crossStart)} ${point(bend, crossEnd)} ${point(major(end) + majorSize + 5, crossEnd)}`,
      ...label(bend + 8, (crossStart + crossEnd) / 2),
    };
  }
  const lane = (vertical ? layout.width : layout.height) - 21 - index % 3 * 6;
  const self = start === end;
  const from = self ? primaryStart + 22 : major(start) - 24;
  const to = primaryStart < primaryEnd || self ? major(end) - 24 : major(end) + majorSize + 22;
  const startAnchor = self ? primaryStart : major(start);
  const endAnchor = self ? major(end) - 5 : major(end) + majorSize + 5;
  return {
    path: `M${point(startAnchor, crossStart)} C${point(from, crossStart)} ${point(from, crossStart)} ${point(from, crossStart + 15)} L${point(from, lane - 7)} Q${point(from, lane)} ${point(from - 7, lane)} L${point(to + 7, lane)} Q${point(to, lane)} ${point(to, lane - 7)} L${point(to, crossEnd + 15)} C${point(to, crossEnd)} ${point(to, crossEnd)} ${point(endAnchor, crossEnd)}`,
    ...label((from + to) / 2, lane),
  };
}
