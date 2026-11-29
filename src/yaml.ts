import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { parseAllDocuments, stringify } from 'yaml';
import { stringifyEntityRef } from '@backstage/catalog-model';
import { validateCatalog, validateConfig, type CatalogEntity, type RepoConfig } from './catalog.ts';

export const GENERATED_MARKER = '# @arch generated catalog v0.1';
const maxBytes = 16 * 1024 * 1024;

function documents(text: string, path: string): unknown[] {
  if (Buffer.byteLength(text) > maxBytes) throw new Error(`${path}: YAML exceeds 16 MiB`);
  const parsed = parseAllDocuments(text, { uniqueKeys: true, schema: 'core' });
  return parsed.map(document => {
    const issue = document.errors[0] ?? document.warnings[0];
    if (issue) throw new Error(`${path}: ${issue.message}`);
    try {
      return document.toJS({ maxAliasCount: 0 });
    } catch (error) {
      throw new Error(`${path}: ${error instanceof Error ? error.message : 'Invalid YAML'}`);
    }
  });
}

export async function parseConfigYaml(text: string, path = 'arch.config.yaml'): Promise<RepoConfig> {
  const parsed = documents(text, path);
  if (parsed.length !== 1) throw new Error(`${path}: Configuration requires exactly one YAML document`);
  return validateConfig(parsed[0]);
}

export async function parseCatalogYaml(text: string, path = 'arch.catalog.yaml'): Promise<CatalogEntity[]> {
  return validateCatalog(documents(text, path));
}

export async function encodeCatalogYaml(input: unknown): Promise<string> {
  const entities = await validateCatalog(input);
  entities.sort((left, right) => stringifyEntityRef(left).localeCompare(stringifyEntityRef(right), 'en'));
  for (const entity of entities) {
    for (const field of ['dependsOn', 'providesApis', 'consumesApis'] as const) entity.spec[field]?.sort();
    entity.spec.architecture.interactions?.sort((left, right) =>
      `${left.type}:${left.target}`.localeCompare(`${right.type}:${right.target}`, 'en'));
  }
  const text = `${GENERATED_MARKER}\n${entities.map(entity => stringify(entity, { sortMapEntries: true, lineWidth: 0 })).join('---\n')}`;
  if (Buffer.byteLength(text) > maxBytes) throw new Error('Generated catalog exceeds 16 MiB');
  return text;
}

export async function readYamlFile(path: string): Promise<string> {
  const initial = await lstat(path);
  if (!initial.isFile() || initial.isSymbolicLink()) throw new Error(`${path}: YAML input must be a regular file, not a symlink`);
  if (initial.size > maxBytes) throw new Error(`${path}: YAML exceeds 16 MiB`);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const details = await handle.stat();
    if (!details.isFile()) throw new Error(`${path}: YAML input must be a regular file`);
    if (details.size > maxBytes) throw new Error(`${path}: YAML exceeds 16 MiB`);
    const text = await handle.readFile('utf8');
    if (Buffer.byteLength(text) > maxBytes) throw new Error(`${path}: YAML exceeds 16 MiB`);
    return text;
  } finally {
    await handle.close();
  }
}

export async function writeGeneratedCatalog(path: string, text: string): Promise<'created' | 'updated' | 'unchanged'> {
  if (/^(catalog-info|arch\.config)\.ya?ml$/i.test(basename(path))) {
    throw new Error(`Refusing to overwrite a catalog/config input: ${path}`);
  }
  if (!text.startsWith(`${GENERATED_MARKER}\n`)) throw new Error('Output must have the generated catalog marker');
  let existed = false;
  let previous: Awaited<ReturnType<typeof lstat>> | undefined;
  try {
    previous = await lstat(path);
    if (!previous.isFile() || previous.isSymbolicLink()) throw new Error(`${path}: Output must be a regular file, not a symlink`);
    const current = await readYamlFile(path);
    if (current.split(/\r?\n/, 1)[0] !== GENERATED_MARKER) {
      throw new Error(`Refusing to overwrite a hand-written file: ${path}`);
    }
    if (current === text) return 'unchanged';
    existed = true;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (existed) {
      const current = await lstat(path);
      if (current.ino !== previous?.ino || current.mtimeMs !== previous?.mtimeMs || current.isSymbolicLink()) {
        throw new Error(`Output changed while generating: ${path}`);
      }
      await rename(temporary, path);
    } else await link(temporary, path);
  } finally {
    await unlink(temporary).catch(error => {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    });
  }
  return existed ? 'updated' : 'created';
}