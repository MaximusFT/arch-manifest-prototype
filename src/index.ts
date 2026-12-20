export {
  validateCatalog, validateConfig, mergeCatalogs, diffCatalogs,
  type CatalogEntity, type RepoConfig, type ArchitectureEdge, type ContractBinding,
} from './catalog.ts';
export { extractFile, extractCatalog, extractRepository, type SourceInput } from './extract.ts';
export { parseConfigYaml, parseCatalogYaml, encodeCatalogYaml, readYamlFile, writeGeneratedCatalog } from './yaml.ts';
export { runCli } from './cli.ts';
export { initializeRepository, type InitialSettings } from './init.ts';
export { catalogToMermaid } from './graph.ts';
export { catalogToMarkdown } from './explore.ts';
export { validateEvidence, type RuntimeEvidence, type RuntimeObservation } from './evidence.ts';
export { analyzeDrift, type DriftFinding, type DriftReport } from './drift.ts';
