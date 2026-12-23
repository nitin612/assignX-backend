import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTENSION = /^[a-z0-9]{1,10}$/;
const FOLDER = 'task-drafts';

/**
 * Private storage for draft files (spec section 6, PM decision 2026-12-23: files stay on the
 * server disk for now; S3 and virus scanning come later). Everything goes through this one
 * service so S3 can replace it without touching the callers.
 *
 * Files live under the private storage root (config chat.storageDir, default "storage"),
 * in task-drafts/<draftId>/, never in the public uploads/ folder. A storage key can never
 * point outside task-drafts/.
 */
@Injectable()
export class DraftStorageService {
  private readonly folderRoot: string;

  constructor(config: ConfigService) {
    const root = path.resolve(config.get<string>('chat.storageDir', 'storage'));
    this.folderRoot = path.join(root, FOLDER);
  }

  /** Stores the bytes and returns the storage key, e.g. task-drafts/<draftId>/<uuid>.pdf */
  async save(draftId: string, data: Buffer, extension?: string): Promise<string> {
    const ext = (extension ?? '').toLowerCase().replace(/^\./, '');
    const name = EXTENSION.test(ext) ? `${randomUUID()}.${ext}` : randomUUID();
    const storageKey = `${FOLDER}/${this.checkDraftId(draftId)}/${name}`;
    const absolute = this.resolve(storageKey);
    await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
    await fs.promises.writeFile(absolute, data, { flag: 'wx' });
    return storageKey;
  }

  /** A stream of the file, or null when it is missing. */
  async open(storageKey: string): Promise<Readable | null> {
    const absolute = this.resolve(storageKey);
    try {
      await fs.promises.access(absolute, fs.constants.R_OK);
    } catch {
      return null;
    }
    return fs.createReadStream(absolute);
  }

  /** Deletes one file. A file that is already gone is not an error. */
  async delete(storageKey: string): Promise<void> {
    const absolute = this.resolve(storageKey);
    await fs.promises.rm(absolute, { force: true });
  }

  /** Deletes many files. Returns the keys that could not be deleted, so callers can retry. */
  async deleteMany(storageKeys: string[]): Promise<string[]> {
    const results = await Promise.allSettled(storageKeys.map((key) => this.delete(key)));
    return storageKeys.filter((_, i) => results[i].status === 'rejected');
  }

  /** Deletes every file of a draft, used when a draft row has been deleted. */
  async deleteDraftFolder(draftId: string): Promise<void> {
    const absolute = path.join(this.folderRoot, this.checkDraftId(draftId));
    await fs.promises.rm(absolute, { recursive: true, force: true });
  }

  private checkDraftId(draftId: string): string {
    if (!UUID.test(draftId)) {
      throw new Error('Invalid draft id for storage');
    }
    return draftId.toLowerCase();
  }

  /** Same idea as ChatService.resolveStoragePath: the key must stay inside task-drafts/. */
  private resolve(storageKey: string): string {
    if (typeof storageKey !== 'string' || !storageKey.startsWith(`${FOLDER}/`)) {
      throw new Error('Invalid storage key');
    }
    const absolute = path.resolve(path.dirname(this.folderRoot), storageKey);
    if (!absolute.startsWith(this.folderRoot + path.sep)) {
      throw new Error('Invalid storage key');
    }
    return absolute;
  }
}
