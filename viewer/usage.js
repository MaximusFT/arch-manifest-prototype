export function projectUsage(ref, incident) {
  const related = incident.get(ref) ?? [];
  const direct = related.filter(edge => edge.target === ref && edge.source !== ref && edge.type !== 'part-of');
  const bindings = related.filter(edge => edge.source === ref && ['provides', 'publishes'].includes(edge.type)).flatMap(provision => {
    const consumers = (incident.get(provision.target) ?? []).filter(edge => edge.target === provision.target && edge.source !== ref &&
      (provision.type === 'publishes' ? ['consumes', 'subscribes'].includes(edge.type) : ['calls', 'consumes', 'subscribes'].includes(edge.type)));
    return consumers.length ? [{ provision, consumers }] : [];
  });
  const edges = [...new Set([...direct, ...bindings.flatMap(({ provision, consumers }) => [provision, ...consumers])])];
  const members = [...new Set([ref, ...edges.flatMap(edge => [edge.source, edge.target])])];
  const users = new Set([...direct, ...bindings.flatMap(binding => binding.consumers)].map(edge => edge.source));
  return { members, edges, direct, bindings, count: users.size };
}

export function projectStorage(ref, incident) {
  const edges = (incident.get(ref) ?? []).filter(edge => edge.target === ref && ['reads', 'writes'].includes(edge.type));
  return {
    members: [...new Set([ref, ...edges.map(edge => edge.source)])],
    edges,
    readers: edges.filter(edge => edge.type === 'reads'),
    writers: edges.filter(edge => edge.type === 'writes'),
  };
}