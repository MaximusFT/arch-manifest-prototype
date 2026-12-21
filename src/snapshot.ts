import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Ajv } from 'ajv';
import { stringifyEntityRef } from '@backstage/catalog-model';
import { buildExplorer } from './explore.ts';
import { maxArtifactBytes, readArtifactBytes, readArtifactFile } from './files.ts';
import { parseCatalogYaml } from './yaml.ts';

type SnapshotInput = { file: string; repository: string; revision: string; workingTree: boolean; sha256: string };
type EdgeReference = { source: string; type: string; target: string };
type DetailSource = { label: string; repository: string; revision: string; path: string; line: number };
type EdgeDetail = { edge: EdgeReference; operation: string; input: string; output: string; condition?: string; fallback?: string;
  example?: string; missing: string; sources: DetailSource[] };
type Scenario = { id: string; title: string; scope: string; steps: { title: string; edge: EdgeReference; condition?: string; operation?: string }[] };
type Rule = { id: string; reason: string; forbid: EdgeReference };
type SnapshotManifest = { version: '0.1'; inputs: SnapshotInput[]; scenarios?: Scenario[]; rules?: Rule[]; edgeDetails?: EdgeDetail[] };

const name = { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{0,79}$' };
const ref = { type: 'string', maxLength: 200, pattern: '^(api|component|resource|system):[a-z0-9_-]+/[a-z0-9._-]+$' };
const label = { type: 'string', minLength: 1, maxLength: 400 };
const revision = { type: 'string', pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' };
const edgeReference = { type: 'object', required: ['source', 'type', 'target'], additionalProperties: false,
  properties: { source: ref, type: { enum: ['depends-on', 'calls', 'publishes', 'subscribes', 'reads', 'writes', 'shares-state', 'hosts', 'uses', 'consumes', 'provides', 'part-of'] }, target: ref } };
const validate = new Ajv().compile<SnapshotManifest>({
  type: 'object', required: ['version', 'inputs'], additionalProperties: false,
  properties: {
    version: { const: '0.1' },
    inputs: { type: 'array', minItems: 1, maxItems: 32, items: {
      type: 'object', required: ['file', 'repository', 'revision', 'workingTree', 'sha256'], additionalProperties: false,
      properties: {
        file: { type: 'string', maxLength: 240, pattern: '^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\\.ya?ml$' },
        repository: name, revision,
        workingTree: { type: 'boolean' }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      },
    } },
    scenarios: { type: 'array', maxItems: 24, items: {
      type: 'object', required: ['id', 'title', 'scope', 'steps'], additionalProperties: false,
      properties: { id: name, title: label, scope: ref, steps: { type: 'array', minItems: 1, maxItems: 30, items: {
        type: 'object', required: ['title', 'edge'], additionalProperties: false,
        properties: { title: label, condition: label, edge: edgeReference, operation: label },
      } } },
    } },
    rules: { type: 'array', maxItems: 50, items: { type: 'object', required: ['id', 'reason', 'forbid'], additionalProperties: false,
      properties: { id: name, reason: label, forbid: edgeReference } } },
    edgeDetails: { type: 'array', maxItems: 100, items: {
      type: 'object', required: ['edge', 'operation', 'input', 'output', 'missing', 'sources'], additionalProperties: false,
      properties: {
        edge: edgeReference, operation: label, input: label, output: label, condition: label, fallback: label,
        example: { type: 'string', minLength: 1, maxLength: 2000 }, missing: label,
        sources: { type: 'array', minItems: 1, maxItems: 8, items: {
          type: 'object', required: ['label', 'repository', 'revision', 'path', 'line'], additionalProperties: false,
          properties: {
            label, revision, line: { type: 'integer', minimum: 1, maximum: 1000000 },
            repository: { type: 'string', pattern: '^[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+$', maxLength: 180 },
            path: { type: 'string', pattern: '^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*$', maxLength: 240 },
          },
        } },
      },
    } },
  },
});

const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export const edgeId = ({ source, type, target }: EdgeReference) =>
  `edge-${digest(JSON.stringify([source, type, target]))}`;

function parseManifest(text: string): SnapshotManifest {
  const value: unknown = JSON.parse(text);
  if (!validate(value)) throw new Error('Invalid snapshot manifest');
  return value;
}

export async function loadSnapshot(path: string) {
  const manifest = parseManifest(await readArtifactFile(path, 'JSON'));
  const root = dirname(await realpath(path));
  const inputs = [...manifest.inputs].sort((left, right) => left.repository.localeCompare(right.repository, 'en'));
  if (new Set(inputs.map(input => input.repository)).size !== inputs.length || new Set(inputs.map(input => input.file)).size !== inputs.length) {
    throw new Error('Duplicate snapshot repository or catalog');
  }
  const catalogs = [];
  const sourceByRef = new Map<string, SnapshotInput>();
  let totalBytes = 0;
  for (const input of inputs) {
    const file = resolve(root, input.file);
    if (await realpath(file) !== file) throw new Error(`Snapshot catalog traverses a symlink: ${input.file}`);
    const bytes = await readArtifactBytes(file, 'YAML');
    if (digest(bytes) !== input.sha256) throw new Error(`Snapshot checksum mismatch: ${input.file}`);
    totalBytes += bytes.length;
    if (totalBytes > maxArtifactBytes * 2) throw new Error('Snapshot catalogs exceed 32 MiB in total');
    const catalog = await parseCatalogYaml(bytes.toString('utf8'), input.file);
    catalogs.push(catalog);
    for (const entity of catalog) sourceByRef.set(stringifyEntityRef(entity), input);
  }
  const model = await buildExplorer(catalogs);
  const edges = new Map([...new Set([...model.incident.values()].flat())].map(edge => [edgeId(edge), edge]));
  const scenarios = [...(manifest.scenarios ?? [])].sort((left, right) => left.id.localeCompare(right.id, 'en'));
  const rules = [...(manifest.rules ?? [])].sort((left, right) => left.id.localeCompare(right.id, 'en'));
  if (new Set(scenarios.map(scenario => scenario.id)).size !== scenarios.length) throw new Error('Duplicate scenario ID');
  if (new Set(rules.map(rule => rule.id)).size !== rules.length) throw new Error('Duplicate snapshot rule ID');
  for (const scenario of scenarios) {
    if (!model.sections.has(scenario.scope)) throw new Error(`Unknown scenario scope: ${scenario.scope}`);
    for (const step of scenario.steps) {
      const edge = edges.get(edgeId(step.edge));
      if (!edge) throw new Error(`Unknown declared edge in scenario ${scenario.id}: ${step.edge.source} ${step.edge.type} ${step.edge.target}`);
      if (step.operation && !edge.operations?.some(operation => operation.name === step.operation)) throw new Error(`Unknown operation in scenario ${scenario.id}: ${step.operation}`);
    }
  }
  const details = new Map<string, Omit<EdgeDetail, 'edge'>>();
  for (const { edge, operation, input, output, condition, fallback, example, missing, sources } of manifest.edgeDetails ?? []) {
    const key = edgeId(edge);
    if (!edges.has(key)) throw new Error(`Unknown declared edge in edgeDetails: ${edge.source} ${edge.type} ${edge.target}`);
    if (details.has(key)) throw new Error(`Duplicate edgeDetails entry: ${key}`);
    details.set(key, { operation, input, output, ...(condition === undefined ? {} : { condition }),
      ...(fallback === undefined ? {} : { fallback }), ...(example === undefined ? {} : { example }), missing,
      sources: sources.map(({ label, repository, revision, path, line }) => ({ label, repository, revision, path, line })) });
  }
  const id = digest(JSON.stringify([
    manifest.version, inputs.map(({ file, repository, revision, workingTree, sha256 }) => [file, repository, revision, workingTree, sha256]),
    scenarios.map(({ id, title, scope, steps }) => [id, title, scope, steps.map(step => [step.title, edgeId(step.edge), step.condition, ...(step.operation ? [step.operation] : [])])]),
    rules.map(({ id, reason, forbid }) => [id, reason, edgeId(forbid)]),
    ...(details.size ? [[...details].sort(([left], [right]) => left.localeCompare(right, 'en'))] : []),
  ]));
  return { id, inputs, scenarios, rules, model, edges, sourceByRef, details };
}

export type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;