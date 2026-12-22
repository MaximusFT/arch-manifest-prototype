import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

export const maxArtifactBytes = 16 * 1024 * 1024;
export const canonicalLines = (text: string) => text.replaceAll('\r\n', '\n');

export async function readArtifactFile(path: string, format: 'JSON' | 'YAML' | 'API definition'): Promise<string> {
  return (await readArtifactBytes(path, format)).toString('utf8');
}

export async function readArtifactBytes(path: string, format: 'JSON' | 'YAML' | 'API definition'): Promise<Buffer> {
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
    const bytes = await handle.readFile();
    if (bytes.length > maxArtifactBytes) throw new Error(`${path}: ${format} exceeds 16 MiB`);
    return bytes;
  } finally {
    await handle.close();
  }
}
