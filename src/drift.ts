import { mergeCatalogs } from './catalog.ts';
import { validateEvidence } from './evidence.ts';
import { compareRuntime, type DriftReport } from './runtime.ts';

export type { DriftFinding, DriftReport } from './runtime.ts';

export async function analyzeDrift(catalogs: readonly unknown[], input: unknown): Promise<DriftReport> {
  const evidence = validateEvidence(input);
  return compareRuntime(await mergeCatalogs(catalogs), evidence);
}
