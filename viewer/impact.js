import { projectStorage, projectUsage } from './usage.js';

const consumerTypes = new Set(['calls', 'consumes', 'subscribes']);

export function fieldFinding(edge, subject) {
  if (!edge.operations?.length) return 'details-unknown';
  const operation = edge.operations.find(entry => entry.name === subject.operation);
  if (!operation) return null;
  if (!subject.field) return 'operation';
  const message = operation[subject.direction];
  if (!message || !(message.usedFields || message.selectedFields || message.schemaFields)) return 'details-unknown';
  if (message.usedFields?.includes(subject.field)) return 'used';
  if (message.selectedFields?.includes(subject.field)) return message.usedFields ? 'selected-not-used' : 'selected-unknown';
  if (message.schemaFields?.includes(subject.field)) return 'schema-only';
  return null;
}

export function impact(subject, nodes, incident, depth = 2) {
  const api = subject.ref.startsWith('api:');
  const resource = subject.ref.startsWith('resource:');
  const incoming = ref => {
    if (ref.startsWith('api:')) return (incident.get(ref) ?? []).filter(edge => edge.target === ref && consumerTypes.has(edge.type)).map(edge => ({ ref: edge.source, edges: [edge] }));
    if (ref.startsWith('resource:')) return projectStorage(ref, incident).edges.map(edge => ({ ref: edge.source, edges: [edge] }));
    const usage = projectUsage(ref, incident);
    return [...usage.direct.map(edge => ({ ref: edge.source, edges: [edge] })), ...usage.bindings.flatMap(({ provision, consumers }) =>
      consumers.map(edge => ({ ref: edge.source, edges: [edge, provision], ambiguous: (incident.get(provision.target) ?? []).filter(candidate =>
        candidate.target === provision.target && ['publishes', 'provides'].includes(candidate.type)).some(candidate => candidate.source !== provision.source) })))];
  };
  const ordered = entries => entries.sort((left, right) => left.ref.localeCompare(right.ref) || left.edges[0].id.localeCompare(right.edges[0].id));
  const allDirect = ordered(incoming(subject.ref));
  const findings = api && subject.operation ? allDirect.flatMap(item => {
    const status = fieldFinding(item.edges[0], subject);
    return status ? [{ ...item, status }] : [];
  }) : [];
  const seeds = api && subject.operation ? findings.filter(item => ['used', 'operation'].includes(item.status)) : allDirect;
  const results = new Map();
  const queue = [];
  const append = (item, level, tail) => {
    if (item.ref === subject.ref) return;
    const references = [...(tail?.references ?? [subject.ref]), item.ref];
    const old = results.get(item.ref);
    if (old) {
      if (old.level === level && JSON.stringify(old.path.map(edge => edge.id)) !== JSON.stringify([...item.edges, ...(tail?.path ?? [])].map(edge => edge.id))) old.alternatives = true;
      if (level === 1) old.direct.push(...item.edges.filter(edge => !old.direct.includes(edge)));
      return;
    }
    const row = { ref: item.ref, level, references, path: [...item.edges, ...(tail?.path ?? [])], direct: level === 1 ? [...item.edges] : [],
      ambiguous: Boolean(item.ambiguous || tail?.ambiguous), alternatives: false };
    results.set(item.ref, row);
    queue.push(row);
  };
  for (const item of seeds) append(item, 1);
  const truncated = new Set();
  for (let index = 0; index < queue.length; index++) {
    const tail = queue[index];
    for (const item of ordered(incoming(tail.ref))) {
      if (tail.level < depth) append(item, tail.level + 1, tail);
      else if (item.ref !== subject.ref && !results.has(item.ref)) truncated.add(item.ref);
    }
  }
  const withContext = row => {
    const visited = new Set();
    let page;
    let microfrontend;
    for (let node = nodes.get(row.ref); node && !visited.has(node.ref); node = nodes.get(node.parent)) {
      visited.add(node.ref);
      if (node.type === 'page' && !page) page = node.ref;
      if (node.type === 'microfrontend' && !microfrontend) microfrontend = node.ref;
    }
    return { ...row, owner: nodes.get(row.ref)?.owner, page, microfrontend };
  };
  return { consumers: queue.map(withContext), findings: findings.map(withContext), truncated: truncated.size,
    providers: api ? [...new Set((incident.get(subject.ref) ?? []).filter(edge => edge.target === subject.ref && ['provides', 'publishes'].includes(edge.type)).map(edge => edge.source))].sort() : [] };
}
