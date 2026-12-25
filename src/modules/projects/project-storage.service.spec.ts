import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import { ProjectStorageService } from './project-storage.service';

async function read(stream: Readable | null): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}

describe('ProjectStorageService (AD-13)', () => {
  const clientId = randomUUID();
  let base: string;
  let root: string;
  let storage: ProjectStorageService;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ad13-unit-'));
    root = path.join(base, 'storage');
    fs.mkdirSync(root);
    storage = new ProjectStorageService(new ConfigService({ chat: { storageDir: root } }));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('saves under task-files/<clientId>/ and opens and deletes the file', async () => {
    const key = await storage.save(clientId, Buffer.from('hello'), 'pdf');
    expect(key).toMatch(new RegExp(`^task-files/${clientId}/[0-9a-f-]{36}\\.pdf$`));
    expect(fs.readFileSync(path.join(root, key), 'utf8')).toBe('hello');
    expect(await read(await storage.open(key))).toBe('hello');
    await storage.delete(key);
    expect(await storage.open(key)).toBeNull();
    await expect(storage.delete(key)).resolves.toBeUndefined(); // already gone
  });

  it('AC14: opens and deletes files a draft left in task-drafts/', async () => {
    const key = `task-drafts/${randomUUID()}/${randomUUID()}.pdf`;
    fs.mkdirSync(path.dirname(path.join(root, key)), { recursive: true });
    fs.writeFileSync(path.join(root, key), 'draft');
    expect(await read(await storage.open(key))).toBe('draft');
    expect(await storage.deleteMany([key])).toEqual([]);
    expect(fs.existsSync(path.join(root, key))).toBe(false);
  });

  it('a key can never leave the two folders', async () => {
    const secret = path.join(base, 'secret.pdf');
    fs.writeFileSync(secret, 'secret');
    fs.writeFileSync(path.join(root, 'chat.pdf'), 'chat');
    const bad = [
      '',
      secret,
      'chat.pdf',
      'chat/a/b.pdf',
      'task-files',
      'task-files/',
      `task-files/${clientId}`,
      'task-files/../chat.pdf',
      'task-files/../../secret.pdf',
      `task-files/${clientId}/../../chat.pdf`,
      `task-files/${clientId}/..`,
      `task-files/${clientId}/%2e%2e/chat.pdf`,
      `task-files/${clientId}\\..\\..\\chat.pdf`,
      `task-files/${clientId}/a.pdf\0`,
      `task-files/${clientId}/a.pdf\n`,
      `task-files-other/${clientId}/a.pdf`,
      `/task-files/${clientId}/a.pdf`,
      null as unknown as string,
    ];
    for (const key of bad) {
      await expect(storage.open(key)).rejects.toThrow('Invalid storage key');
      await expect(storage.delete(key)).rejects.toThrow('Invalid storage key');
    }
    expect(await storage.deleteMany(bad)).toEqual(bad);
    expect(fs.existsSync(secret)).toBe(true);
    expect(fs.existsSync(path.join(root, 'chat.pdf'))).toBe(true);
  });

  it('refuses a client id or extension that would change the path', async () => {
    await expect(storage.save('../x', Buffer.from('a'), 'pdf')).rejects.toThrow();
    for (const extension of ['../../x', 'p/f', '', '.pdf']) {
      await expect(storage.save(clientId, Buffer.from('a'), extension)).rejects.toThrow();
    }
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('AC10: a write that fails half way leaves nothing behind', async () => {
    jest.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (file) => {
      fs.writeFileSync(file as string, 'half');
      throw new Error('ENOSPC');
    });
    await expect(storage.save(clientId, Buffer.from('whole'), 'pdf')).rejects.toThrow('ENOSPC');
    expect(fs.readdirSync(path.join(root, 'task-files', clientId))).toEqual([]);
  });

  it('deleteMany deletes the rest and returns only the keys that failed', async () => {
    const keys = [
      await storage.save(clientId, Buffer.from('1'), 'pdf'),
      await storage.save(clientId, Buffer.from('2'), 'pdf'),
    ];
    expect(await storage.deleteMany([keys[0], 'bad', keys[1]])).toEqual(['bad']);
    expect(fs.readdirSync(path.join(root, 'task-files', clientId))).toEqual([]);
  });
});
