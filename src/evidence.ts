import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';

export type RuntimeObservation = {
  id: string;
  type: 'calls';
  source?: string;
  target?: string;
};

export type RuntimeEvidence = {
  version: '0.1';
  provenance: {
    source: string;
    runId: string;
    applicationVersion: string;
    environment: string;
    scenario: string;
  };
  coveredCallers: string[];
  observations: RuntimeObservation[];
};

const ajv = new Ajv({ allErrors: true });
const evidenceShape = ajv.compile<RuntimeEvidence>(JSON.parse(
  readFileSync(new URL('../evidence.schema.json', import.meta.url), 'utf8'),
));

export function validateEvidence(input: unknown): RuntimeEvidence {
  if (!evidenceShape(input)) {
    throw new Error(`Invalid runtime evidence: ${ajv.errorsText(evidenceShape.errors)}`);
  }
  const observationIds = new Set<string>();
  for (const { id } of input.observations) {
    if (observationIds.has(id)) throw new Error(`Duplicate runtime observation id: ${id}`);
    observationIds.add(id);
  }
  return structuredClone(input);
}
