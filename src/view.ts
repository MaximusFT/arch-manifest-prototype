import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { buildExplorer } from './explore.ts';
import { querySnapshot, queryTools } from './queries.ts';
import { edgeId, type Snapshot } from './snapshot.ts';

const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/layout.js', ['layout.js', 'text/javascript; charset=utf-8']],
  ['/webmcp.js', ['webmcp.js', 'text/javascript; charset=utf-8']],
]);

export async function startViewer(inputs: readonly unknown[], port = 4173, snapshot?: Snapshot, webmcp = false) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid viewer port');
  const model = snapshot?.model ?? await buildExplorer(inputs);
  const data = JSON.stringify({
    snapshot: snapshot ? querySnapshot(snapshot, 'get_snapshot', {}) : undefined,
    tools: snapshot && webmcp ? queryTools : undefined,
    roots: model.roots,
    overview: model.overview.map(({ declarations, ...edge }) => ({ ...edge, evidenceIds: declarations.map(edgeId) })),
    nodes: [...model.byRef].map(([ref, entity]) => ({
      ref, name: entity.metadata.name, kind: entity.kind, type: entity.spec.type,
      description: entity.metadata.description, owner: entity.spec.owner, system: entity.spec.system,
      definition: entity.kind === 'API' ? entity.spec.definition : undefined,
      parent: entity.spec.subcomponentOf, source: entity.spec.architecture.source,
      repository: snapshot?.sourceByRef.get(ref)?.repository,
      revision: snapshot?.sourceByRef.get(ref)?.revision,
      workingTree: snapshot?.sourceByRef.get(ref)?.workingTree,
      children: model.childrenByParent.get(ref) ?? [],
    })),
    edges: [...new Set([...model.incident.values()].flat())].map(edge => {
      const id = edgeId(edge);
      return { ...edge, id, consumerDetails: snapshot?.details.get(id) };
    }),
    contracts: [...model.contractByRef.values()],
  });
  const server = createServer(async (request, response) => {
    const address = server.address();
    const host = address && typeof address !== 'string' ? `127.0.0.1:${address.port}` : '';
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.headers.host !== host || request.method !== 'GET') {
      response.writeHead(403).end();
    } else if (request.url === '/api/catalog') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(data);
    } else if (snapshot && request.url?.startsWith('/api/query?') && request.url.length <= 4096) {
      try {
        const params = new URLSearchParams(request.url.slice('/api/query?'.length));
        const result = querySnapshot(snapshot, params.get('tool') ?? '', JSON.parse(params.get('args') ?? '{}'));
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
      } catch {
        response.writeHead(400).end('Invalid snapshot query');
      }
    } else if (routes.has(request.url ?? '')) {
      const [file, contentType] = routes.get(request.url!)!;
      try {
        const body = await readFile(new URL(`../viewer/${file}`, import.meta.url));
        response.writeHead(200, { 'Content-Type': contentType }).end(body);
      } catch {
        response.writeHead(500).end('Viewer asset unavailable');
      }
    } else response.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Viewer did not bind to loopback');
  return { server, url: `http://127.0.0.1:${address.port}` };
}