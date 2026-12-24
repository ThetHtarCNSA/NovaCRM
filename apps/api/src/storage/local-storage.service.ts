import { type FileHandle, mkdir, open, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { StorageService } from './storage.service';

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** `<tenant id>/<file id>`: nothing else can become a path. */
const KEY = new RegExp(`^${UUID}/${UUID}$`);

/** Files in a folder of this machine (STORAGE_DIR): local development and tests. */
export class LocalStorageService extends StorageService {
  constructor(private readonly root: string) {
    super();
  }

  async save(key: string, content: Buffer): Promise<void> {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, content, { flag: 'wx' });
    } catch (error) {
      // Never leave a half-written file (e.g. disk full).
      if (!isCode(error, 'EEXIST')) await rm(path, { force: true });
      throw error;
    }
  }

  async open(key: string): Promise<Readable | null> {
    let file: FileHandle;
    try {
      file = await open(this.path(key), 'r');
    } catch (error) {
      if (isCode(error, 'ENOENT')) return null;
      throw error;
    }
    // Closes the file when it ends or is destroyed.
    return file.createReadStream();
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  private path(key: string): string {
    if (!KEY.test(key)) throw new Error('invalid storage key');
    return join(this.root, key);
  }
}

function isCode(error: unknown, code: string): boolean {
  return (error as { code?: unknown } | null)?.code === code;
}
