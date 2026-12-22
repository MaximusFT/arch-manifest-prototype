import { LineCounter, parseDocument, type Node } from 'yaml';
import type { CatalogEntity, RepoConfig } from './catalog.ts';

type Segment = string | number;
export type Locate = (...path: Segment[]) => number | undefined;
export const configLocations = new WeakMap<RepoConfig, Locate>();

export function sourceLocations(text: string, baseLine = 1): Locate {
  const counter = new LineCounter();
  const document = parseDocument(text, { lineCounter: counter });
  return (...path) => {
    const node = (path.length ? document.getIn(path, true) : document.contents) as Node | undefined;
    return node?.range ? baseLine - 1 + counter.linePos(node.range[0]).line : undefined;
  };
}

export function anchorNested(entity: CatalogEntity, path: string, locate: Locate) {
  const architecture = entity.spec.architecture;
  const attach = (entry: { source?: { path: string; line: number } }, ...segments: Segment[]) => {
    const line = locate('spec', 'architecture', ...segments);
    if (line !== undefined && !entry.source) entry.source = { path, line };
  };
  architecture.interactions?.forEach((relation, index) => {
    attach(relation, 'interactions', index);
    relation.operations?.forEach((operation, offset) => attach(operation, 'interactions', index, 'operations', offset));
  });
  const policy = architecture.storagePolicy;
  policy?.access?.forEach((rule, index) => attach(rule, 'storagePolicy', 'access', index));
  if (policy?.retention) attach(policy.retention, 'storagePolicy', 'retention');
  return entity;
}