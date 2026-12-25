import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';

const UPLOADS_FOLDER = 'task-files';
/** Tasks made from a draft keep their files where the draft had them. */
const DRAFTS_FOLDER = 'task-drafts';

/** Storage keys of a task's files start with one of these. */
export const TASK_FILE_KEY_PREFIXES: readonly string[] = [
  `${UPLOADS_FOLDER}/`,
  `${DRAFTS_FOLDER}/`,
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTENSION = /^[a-z0-9]{1,10}$/;
/** <folder>/<owner id>/<name>. No part can be "..", so a key cannot leave its folder. */
const STORAGE_KEY = new RegExp(
  `^(?:${UPLOADS_FOLDER}|${DRAFTS_FOLDER})/[0-9a-f-]{36}/[0-9a-z-]{1,64}(?:\\.[a-z0-9]{1,10})?$`,
  'i',
);

/**
 * Private storage for task files (work spec 4.5). Files live under the private storage root
 * (config chat.storageDir, default "storage") in task-files/<clientId>/, never in the public
 * uploads/ folder.
 */
@Injectable()
export class ProjectStorageService {
  private readonly root: string;

  constructor(config: ConfigService) {
    this.root = path.resolve(config.get<string>('chat.storageDir', 'storage'));
  }

  /** Stores the bytes and returns the storage key. If it fails, no part of the file stays. */
  async save(clientId: string, data: Buffer, extension: string): Promise<string> {
    if (!UUID.test(clientId)) throw new Error('Invalid client id for storage');
    if (!EXTENSION.test(extension)) throw new Error('Invalid extension for storage');
    const storageKey = `${UPLOADS_FOLDER}/${clientId.toLowerCase()}/${randomUUID()}.${extension}`;
    const absolute = this.resolve(storageKey);
    await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
    try {
      await fs.promises.writeFile(absolute, data, { flag: 'wx' });
    } catch (error) {
      await fs.promises.rm(absolute, { force: true }).catch(() => undefined);
      throw error;
    }
    return storageKey;
  }

  /** A stream of the file, or null when it is missing or cannot be read. */
  async open(storageKey: string): Promise<Readable | null> {
    const absolute = this.resolve(storageKey);
    try {
      // Opened here, not by the stream, so a missing file is known before the answer starts.
      const handle = await fs.promises.open(absolute, 'r');
      return handle.createReadStream();
    } catch {
      return null;
    }
  }

  /** Deletes one file. A file that is already gone is not an error. */
  async delete(storageKey: string): Promise<void> {
    await fs.promises.rm(this.resolve(storageKey), { force: true });
  }

  /** Deletes many files. Returns the keys that could not be deleted. Never throws. */
  async deleteMany(storageKeys: string[]): Promise<string[]> {
    const results = await Promise.allSettled(storageKeys.map((key) => this.delete(key)));
    return storageKeys.filter((_, i) => results[i].status === 'rejected');
  }

  private resolve(storageKey: string): string {
    if (typeof storageKey !== 'string' || !STORAGE_KEY.test(storageKey)) {
      throw new Error('Invalid storage key');
    }
    return path.join(this.root, storageKey);
  }
}
