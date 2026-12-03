import { symlink } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function createLinkFixture(target, alias, type = 'file') {
  try {
    await symlink(target, alias, type);
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    // Junctions exercise the same link rejection without Windows file symlink privileges.
    await symlink(type === 'dir' ? target : dirname(target), alias, 'junction');
  }
}
