import { parseAllDocuments } from './vendor/yaml/index.js';
import validate from './catalog-validator.js';
import { projectCatalogs, projectExplorer, validateRelationships, viewerModel } from './projection.js';

const limit = 16 * 1024 * 1024;
const encoder = new TextEncoder();

export async function parse(text, includeEntities = false) {
  if (encoder.encode(text).length > limit) throw new Error('Catalog exceeds 16 MiB');
  const entities = parseAllDocuments(text, { uniqueKeys: true, schema: 'core' }).map(document => {
    if (document.errors.length || document.warnings.length) throw new Error('Malformed YAML manifest');
    return document.toJS({ maxAliasCount: 0 });
  });
  if (!validate(entities) || entities.some(({ kind, spec }) =>
    (kind !== 'System' && (typeof spec.type !== 'string' || !spec.type.trim())) ||
    (['API', 'Component'].includes(kind) && (typeof spec.lifecycle !== 'string' || !spec.lifecycle.trim())) ||
    (kind === 'API' && (typeof spec.definition !== 'string' || !spec.definition.trim())))) {
    throw new Error('Invalid architecture catalog. Choose a generated YAML manifest.');
  }
  validateRelationships(entities);
  const merged = projectCatalogs([entities]);
  const ids = new Map(await Promise.all(merged.edges.map(async edge => {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([edge.source, edge.type, edge.target])));
    return [edge, `edge-${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`];
  })));
  return { loaded: true, ...viewerModel(projectExplorer(merged), edge => ids.get(edge)), ...(includeEntities ? { catalog: merged.entities } : {}) };
}

export async function open(path, location, includeText = false) {
  if (!/^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.ya?ml$/.test(path)) {
    throw new Error('Startup manifest must be a relative YAML path on this site.');
  }
  const response = await fetch(new URL(path, location), { redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('Could not load the startup manifest.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Catalog exceeds 16 MiB');
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  const model = await parse(text, includeText);
  return includeText ? { model, text } : model;
}