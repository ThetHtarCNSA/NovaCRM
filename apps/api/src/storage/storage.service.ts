import type { Readable } from 'node:stream';

/**
 * Where file contents live, behind one interface: local disk today
 * (LocalStorageService), S3 later. Used as the injection token.
 *
 * Keys are made by the API (`<tenant id>/<random uuid>`), never from user
 * input. Access control is the caller's job: check permissions before open().
 */
export abstract class StorageService {
  /** Saves a new file. Fails when the key already exists. */
  abstract save(key: string, content: Buffer): Promise<void>;
  /** The file's content; null when it does not exist. */
  abstract open(key: string): Promise<Readable | null>;
  /** Deletes the file; no error when it does not exist. */
  abstract delete(key: string): Promise<void>;
}
