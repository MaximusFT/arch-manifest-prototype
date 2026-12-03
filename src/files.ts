import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

export const maxArtifactBytes = 16 * 1024 * 1024;

export async function readArtifactFile(path: string, format: 'JSON' | 'YAML'): Promise<string> {
  const initial = await lstat(path);
  if (!initial.isFile() || initial.isSymbolicLink()) {
    throw new Error(`${path}: ${format} input must be a regular file, not a symlink`);
  }
  if (initial.size > maxArtifactBytes) throw new Error(`${path}: ${format} exceeds 16 MiB`);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const details = await handle.stat();
    if (!details.isFile()) throw new Error(`${path}: ${format} input must be a regular file`);
    if (details.size > maxArtifactBytes) throw new Error(`${path}: ${format} exceeds 16 MiB`);
    const text = await handle.readFile('utf8');
    if (Buffer.byteLength(text) > maxArtifactBytes) throw new Error(`${path}: ${format} exceeds 16 MiB`);
    return text;
  } finally {
    await handle.close();
  }
}
