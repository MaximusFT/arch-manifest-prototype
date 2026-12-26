import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Ajv } from 'ajv';
import { browserModule, browserModules, yamlBrowserAsset } from './browser-assets.ts';
import { buildExplorer } from './explore.ts';
import { maxArtifactBytes } from './files.ts';
import { viewerModel } from './projection.ts';
import { querySnapshot, queryTools } from './queries.ts';
import { edgeId, type Snapshot } from './snapshot.ts';
import { parseCatalogYaml } from './yaml.ts';

const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/layout.js', ['layout.js', 'text/javascript; charset=utf-8']],
  ['/usage.js', ['usage.js', 'text/javascript; charset=utf-8']],
  ['/frontend.js', ['frontend.js', 'text/javascript; charset=utf-8']],
  ['/research.js', ['research.js', 'text/javascript; charset=utf-8']],
  ['/impact.js', ['impact.js', 'text/javascript; charset=utf-8']],
  ['/analysis-panel.js', ['analysis-panel.js', 'text/javascript; charset=utf-8']],
  ['/demo.js', ['demo.js', 'text/javascript; charset=utf-8']],
  ['/static-catalog.js', ['static-catalog.js', 'text/javascript; charset=utf-8']],
  ['/webmcp.js', ['webmcp.js', 'text/javascript; charset=utf-8']],
]);

type StepPreview = {
  snapshotId: string; edgeId: string; title: string; input: string; decision: string;
  branches: { title: string; outcome: string }[]; output: string;
  proposal: string; proposedPath: string; fields: { name: string; current: string; proposed: string }[];
  consumer: string; consumerSource: string; caveat: string;
};

const text = { type: 'string', minLength: 1, maxLength: 400 };
const record = (properties: Record<string, object>) => ({
  type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
});
const validatePreview = new Ajv().compile<StepPreview>(record({
  snapshotId: { type: 'string', pattern: '^[a-f0-9]{64}$' }, edgeId: { type: 'string', pattern: '^edge-[a-f0-9]{64}$' },
  title: text, input: text, decision: text, output: text, proposal: text, proposedPath: text, consumer: text, caveat: text,
  consumerSource: { type: 'string', maxLength: 500, pattern: '^https://github\\.com/[a-zA-Z0-9_-]+/[a-zA-Z0-9._-]+/blob/(?:[a-f0-9]{40}|[a-f0-9]{64})/(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*#L[1-9][0-9]*$' },
  branches: { type: 'array', minItems: 2, maxItems: 4, items: record({ title: text, outcome: text }) },
  fields: { type: 'array', minItems: 1, maxItems: 8, items: record({ name: text, current: text, proposed: text }) },
}));

export async function startViewer(inputs: readonly unknown[], port = 4173, snapshot?: Snapshot, webmcp = false, preview?: unknown) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid viewer port');
  if (preview !== undefined && (!validatePreview(preview) || snapshot?.id !== preview.snapshotId || !snapshot.edges.has(preview.edgeId))) {
    throw new Error('Step preview must match a declared edge in this snapshot');
  }
  const project = (model: Awaited<ReturnType<typeof buildExplorer>>, loaded: boolean, source?: Snapshot) => {
    const base = viewerModel(model, edgeId);
    return {
      ...base,
      loaded,
      catalog: [...model.byRef.values()],
      preview: source ? preview : undefined,
      snapshot: source ? querySnapshot(source, 'get_snapshot', {}) : undefined,
      journeys: source?.scenarios.map(entry => querySnapshot(source, 'get_scenario', { id: entry.id })),
      tools: source && webmcp ? queryTools : undefined,
      nodes: base.nodes.map(({ ref, ...node }) => ({
        ref, ...node,
        repository: source?.sourceByRef.get(ref)?.repository,
        revision: source?.sourceByRef.get(ref)?.revision,
        workingTree: source?.sourceByRef.get(ref)?.workingTree,
      })),
      edges: base.edges.map(edge => ({ ...edge, consumerDetails: source?.details.get(edge.id) })),
    };
  };
  const data = JSON.stringify(project(snapshot?.model ?? await buildExplorer(inputs), Boolean(snapshot || inputs.length), snapshot));
  const browserCache = new Map<string, Promise<string>>();
  const server = createServer(async (request, response) => {
    const address = server.address();
    const host = address && typeof address !== 'string' ? `127.0.0.1:${address.port}` : '';
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.headers.host !== host) {
      response.writeHead(403).end();
    } else if (request.method === 'POST' && request.url === '/api/open-catalog') {
      if (request.headers.origin !== `http://${host}` || request.headers['content-type'] !== 'application/yaml') {
        response.writeHead(403).end();
        return;
      }
      const tooLarge = () => response.writeHead(413, { Connection: 'close' }).end('Catalog exceeds 16 MiB');
      if (Number(request.headers['content-length']) > maxArtifactBytes) {
        tooLarge();
        return;
      }
      try {
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
          length += chunk.length;
          if (length > maxArtifactBytes) {
            tooLarge();
            return;
          }
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        const catalog = await parseCatalogYaml(bytes.toString('utf8'));
        const model = await buildExplorer([catalog]);
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...project(model, true), catalogId: createHash('sha256').update(bytes).digest('hex') }));
      } catch {
        response.writeHead(400).end('Invalid architecture catalog. Choose a generated YAML manifest.');
      }
    } else if (request.method !== 'GET') {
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
    } else if (browserModules.some(member => `/${member}` === request.url) || yamlBrowserAsset(request.url ?? '')) {
      const path = request.url!;
      try {
        const member = browserModules.find(name => `/${name}` === path);
        if (member && !browserCache.has(member)) browserCache.set(member, browserModule(member));
        const body = member ? await browserCache.get(member) : await readFile(yamlBrowserAsset(path)!, 'utf8');
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(body);
      } catch {
        response.writeHead(404).end('Viewer asset unavailable');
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