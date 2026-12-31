import {
  mkdtemp,
  open,
  unlink,
  rmdir,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const filesystem = { mkdtemp, open, unlink, rmdir };
/** The returned handle is the only reference to the private file. Initialization
 * failures close it and retry path cleanup without replacing the original error.
 */
export async function openUploadSpool(
  fs: {
    mkdtemp: (prefix: string) => Promise<string>;
    open: typeof open;
    unlink: typeof unlink;
    rmdir: typeof rmdir;
  } = filesystem,
) {
  let directory: string | undefined;
  let path: string | undefined;
  let handle: FileHandle | undefined;
  try {
    directory = await fs.mkdtemp(join(tmpdir(), 'dcs-upload-'));
    path = join(directory, 'body');
    handle = await fs.open(path, 'wx+', 0o600);
    await fs.unlink(path);
    path = undefined;
    await fs.rmdir(directory);
    return handle;
  } catch (error) {
    await handle?.close().catch(() => undefined);
    if (path) await fs.unlink(path).catch(() => undefined);
    if (directory) await fs.rmdir(directory).catch(() => undefined);
    throw error;
  }
}
