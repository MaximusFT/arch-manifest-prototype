export const directions = ['request', 'response'];
export const fieldKinds = ['schemaFields', 'selectedFields', 'usedFields'];
const maxBytes = 16 * 1024 * 1024;

export async function fingerprint(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function validateJourneys(payload, catalogId, nodes, edges) {
  const label = value => typeof value === 'string' && value.length > 0 && value.length <= 400;
  if (!payload || payload.version !== '0.1' || payload.catalogId !== catalogId || !catalogId) throw new Error('Journeys do not match this manifest.');
  if (!Array.isArray(payload.scenarios) || payload.scenarios.length > 24) throw new Error('Invalid journeys document.');
  const seen = new Set();
  return payload.scenarios.map(entry => {
    if (!entry || typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(entry.id) || seen.has(entry.id) || !label(entry.title) || nodes.get(entry.scope)?.kind !== 'Component' ||
        !Array.isArray(entry.steps) || !entry.steps.length || entry.steps.length > 30) throw new Error('Invalid journey definition.');
    seen.add(entry.id);
    return { id: entry.id, title: entry.title, scope: entry.scope, steps: entry.steps.map(step => {
      const edge = edges.get(step?.edgeId);
      if (!edge || !label(step.title) || (step.condition !== undefined && !label(step.condition)) ||
          (step.operation !== undefined && (!label(step.operation) || !edge.operations?.some(operation => operation.name === step.operation)))) {
        throw new Error('Journeys contain an invalid step, unknown declaration or unknown operation.');
      }
      return { title: step.title, condition: step.condition, operation: step.operation, edge };
    }) };
  });
}

export async function readLocal(file) {
  if (file.size > maxBytes) throw new Error('File exceeds 16 MiB.');
  return file.text();
}

export async function readSiteFile(path, url, extension) {
  const allowed = /^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(?:json|ya?ml)$/;
  if (!allowed.test(path) || !path.endsWith(extension)) throw new Error('Expected a relative file path on this site.');
  const response = await fetch(new URL(path, url), { redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('Could not load the bundled file.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return text + decoder.decode();
    length += value.length;
    if (length > maxBytes) { await reader.cancel(); throw new Error('File exceeds 16 MiB.'); }
    text += decoder.decode(value, { stream: true });
  }
}

export function searchIndex(nodes, edges) {
  const entries = nodes.map(node => ({ ref: node.ref, group: node.kind, label: node.ref,
    text: [node.ref, node.name, node.kind, node.type, node.description, node.owner, node.system].filter(Boolean).join(' ').toLowerCase() }));
  for (const edge of edges) for (const operation of edge.operations ?? []) {
    entries.push({ ref: edge.source, edge, operation: operation.name, group: 'Operation', label: `${operation.name} · ${edge.target} · ${edge.source}`, text: operation.name.toLowerCase() });
    for (const direction of directions) for (const kind of fieldKinds) for (const field of operation[direction]?.[kind] ?? []) {
      entries.push({ ref: edge.source, edge, operation: operation.name, direction, field, group: 'Field',
        label: `${field} · ${direction} · ${kind} · ${operation.name} · ${edge.target} · ${edge.source}`, text: field.toLowerCase() });
    }
  }
  return entries;
}

export function searchCatalog(entries, query, matches = () => true, limit = 120) {
  const term = query.trim().toLowerCase();
  const hits = [];
  let total = 0;
  let hidden = 0;
  for (const entry of entries) {
    if (!(entry.group === 'Field' ? entry.text === term : entry.text.includes(term))) continue;
    total++;
    if (!matches(entry.ref, entry.edge)) hidden++;
    else if (hits.length < limit) hits.push(entry);
  }
  return { hits, total, hidden };
}

export function distanceFrom(ref, incident, depth, direction) {
  const distances = new Map([[ref, 0]]);
  const queue = [ref];
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index];
    const nextDistance = distances.get(current) + 1;
    if (nextDistance > depth) continue;
    for (const edge of incident.get(current) ?? []) {
      if (edge.type === 'in-system' || (direction === 'incoming' && edge.target !== current) || (direction === 'outgoing' && edge.source !== current)) continue;
      const next = edge.source === current ? edge.target : edge.source;
      if (distances.has(next)) continue;
      distances.set(next, nextDistance);
      queue.push(next);
    }
  }
  return distances;
}

export function viewStore(catalogId, storage) {
  const key = `architecture-explorer:views:${catalogId}`;
  let volatile = false;
  let entries = [];
  try {
    const raw = JSON.parse(storage.getItem(key) ?? '[]');
    if (Array.isArray(raw)) entries = raw.filter(entry => typeof entry?.name === 'string' && typeof entry.fragment === 'string' && (!entry.fragment || entry.fragment.startsWith('#')) && entry.name.length <= 80 && entry.fragment.length <= 65536).slice(0, 30);
  } catch { volatile = true; }
  return {
    get entries() { return entries; },
    get volatile() { return volatile; },
    write(next) {
      entries = next.slice(0, 30);
      if (!volatile) {
        try { storage.setItem(key, JSON.stringify(entries)); }
        catch { volatile = true; }
      }
    },
  };
}
