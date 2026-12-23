import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DraftStorageService } from './draft-storage.service';

const DRAFT = '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const OTHER = '11111111-2222-4333-8444-555555555555';

async function read(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c as Buffer));
  return Buffer.concat(chunks).toString();
}

describe('DraftStorageService', () => {
  let root: string;
  let storage: DraftStorageService;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-storage-'));
    storage = new DraftStorageService({ get: () => root } as unknown as ConfigService);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('saves under the private root in task-drafts/<draftId>/, never in uploads/', async () => {
    const key = await storage.save(DRAFT, Buffer.from('hello'), 'PDF');
    expect(key).toMatch(new RegExp(`^task-drafts/${DRAFT}/[0-9a-f-]{36}\\.pdf$`));
    expect(fs.readFileSync(path.join(root, key), 'utf8')).toBe('hello');
    expect(key).not.toContain('uploads');
  });

  it('never uses the original file name, and drops an odd extension', async () => {
    const key = await storage.save(DRAFT, Buffer.from('x'), '../../evil sh');
    expect(key).toMatch(new RegExp(`^task-drafts/${DRAFT}/[0-9a-f-]{36}$`));
  });

  it('opens a saved file and returns null for a missing one', async () => {
    const key = await storage.save(DRAFT, Buffer.from('content'), 'txt');
    expect(await read((await storage.open(key))!)).toBe('content');
    expect(await storage.open(`task-drafts/${DRAFT}/missing.txt`)).toBeNull();
  });

  it('deletes one file, many files, and a whole draft folder', async () => {
    const a = await storage.save(DRAFT, Buffer.from('a'), 'txt');
    const b = await storage.save(DRAFT, Buffer.from('b'), 'txt');
    const c = await storage.save(OTHER, Buffer.from('c'), 'txt');
    await storage.delete(a);
    expect(fs.existsSync(path.join(root, a))).toBe(false);
    await storage.delete(a); // already gone is fine
    expect(await storage.deleteMany([b, c])).toEqual([]);
    await storage.save(DRAFT, Buffer.from('d'), 'txt');
    await storage.deleteDraftFolder(DRAFT);
    expect(fs.existsSync(path.join(root, 'task-drafts', DRAFT))).toBe(false);
  });

  it.each([
    '../secret.txt',
    'task-drafts/../../etc/passwd',
    'task-drafts/../chat/x.png',
    '/etc/passwd',
    'chat/projects/x.png',
    'task-drafts',
  ])('refuses a storage key outside task-drafts/: %p', async (key) => {
    await expect(storage.open(key)).rejects.toThrow('Invalid storage key');
    await expect(storage.delete(key)).rejects.toThrow('Invalid storage key');
  });

  it('refuses a draft id that is not a uuid', async () => {
    await expect(storage.save('../x', Buffer.from('a'))).rejects.toThrow('Invalid draft id');
    await expect(storage.deleteDraftFolder('..')).rejects.toThrow('Invalid draft id');
  });
});
