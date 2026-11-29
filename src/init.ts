import { open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEntityRef, stringifyEntityRef } from '@backstage/catalog-model';
import { stringify } from 'yaml';
import { validateConfig, type RepoConfig } from './catalog.ts';

export type InitialSettings = { namespace: string; application: string; system: string; owner: string };

export async function initializeRepository(root: string, settings: InitialSettings): Promise<RepoConfig> {
  const namespace = settings.namespace.toLowerCase();
  const reference = (value: string, defaultKind: string): string => stringifyEntityRef(
    parseEntityRef(value, { defaultKind, defaultNamespace: namespace }),
  );
  const config = await validateConfig({
    version: '0.1', namespace, application: reference(settings.application, 'component'),
    defaults: {
      system: reference(settings.system, 'system'), owner: reference(settings.owner, 'group'), lifecycle: 'experimental',
    },
    output: 'arch.catalog.yaml', include: ['src/**/*'], exclude: ['**/*.test.*', '**/*.spec.*'],
  });
  const path = join(root, 'arch.config.yaml');
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(stringify(config), 'utf8');
    await handle.sync();
  } catch (error) {
    await handle.close();
    await unlink(path);
    throw error;
  }
  await handle.close();
  return config;
}