import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma/prisma.service';
import {
  DRAFT_FILE_TYPES,
  NOT_SUPPORTED,
  checkFileType,
  cleanFileName,
  extensionOf,
} from './draft-file-type';
import { DraftFilesService, FILE_NOT_FOUND } from './draft-files.service';
import { DraftIdentityService } from './draft-identity.service';
import { DraftStorageService } from './draft-storage.service';

const SPEC_6_3 =
  'pdf, doc, docx, txt, md, rtf, csv, xls, xlsx, ppt, pptx, png, jpg, jpeg, webp, gif, svg, fig, sketch, ai, psd, mp4, mov, webm, mp3, wav, m4a, aac, zip, json, yaml, yml'.split(
    ', ',
  );

describe('draft file types (AD-6)', () => {
  it('AC3 (6.3): accepts exactly the 32 types of the spec', () => {
    expect(Object.keys(DRAFT_FILE_TYPES).sort()).toEqual([...SPEC_6_3].sort());
    for (const ext of SPEC_6_3)
      expect(checkFileType(`a.${ext}`, Buffer.from('data')).ok).toBe(true);
  });

  it('AC3 (6.3): refuses other types and names with no extension, whatever the case', () => {
    for (const name of [
      'a.exe',
      'a.html',
      'a.htm',
      'a.js',
      'a.php',
      'a.sh',
      'a.bat',
      'pdf',
      '.pdf',
      'a.',
      'a.pdf.exe',
    ]) {
      expect(checkFileType(name, Buffer.from('data'))).toEqual({
        ok: false,
        reason: NOT_SUPPORTED,
      });
    }
    expect(checkFileType('REPORT.PDF', Buffer.from('%PDF-1.7'))).toMatchObject({
      ok: true,
      contentType: 'application/pdf',
    });
  });

  it('the type stored comes from the extension, not from what the browser says', () => {
    expect(checkFileType('song.mp3', Buffer.from('ID3'))).toMatchObject({
      contentType: 'audio/mpeg',
    });
    expect(extensionOf('archive.tar.zip')).toBe('zip');
  });

  it('AC10 (6.10): refuses an empty file', () => {
    expect(checkFileType('a.pdf', Buffer.alloc(0))).toEqual({ ok: false, reason: NOT_SUPPORTED });
  });

  it('AC10 (6.10): refuses a web page or script renamed to an accepted type', () => {
    for (const start of [
      '<!DOCTYPE html><p>x',
      '  <html><body>',
      '\uFEFF<script>alert(1)</script>',
      '<?php echo 1;',
      '#!/bin/sh\nrm -rf /',
      '<iframe src=x>',
      '\n\n<BODY onload=x>',
    ]) {
      for (const ext of ['pdf', 'txt', 'png', 'svg', 'json']) {
        expect(checkFileType(`a.${ext}`, Buffer.from(start))).toEqual({
          ok: false,
          reason: NOT_SUPPORTED,
        });
      }
    }
  });

  it.each([
    ['a comment', Buffer.from('<!-- x --> <!-- y -->\n<!doctype html>')],
    ['an XML declaration', Buffer.from('<?xml version="1.0"?>\n<html>')],
    ['a long comment', Buffer.from(`<!--${'x'.repeat(2000)}--><script>`)],
    ['nothing, with a meta tag first', Buffer.from('<meta charset=utf-8><script>')],
    ['a UTF-16 mark', Buffer.from('\ufeff<html>', 'utf16le')],
  ])('refuses a web page that starts with %s (AD-13, work spec 4.9)', (_name, content) => {
    for (const name of ['brief.txt', 'brief.pdf', 'brief.png']) {
      expect(checkFileType(name, content)).toEqual({ ok: false, reason: NOT_SUPPORTED });
    }
  });

  it('still accepts comments, UTF-16 text and SVG with an XML declaration (AD-13)', () => {
    expect(checkFileType('a.md', Buffer.from('<!-- note --># Brief')).ok).toBe(true);
    expect(checkFileType('a.txt', Buffer.from('\ufeffMy brief', 'utf16le')).ok).toBe(true);
    const svg = '<?xml version="1.0"?><!-- x --><!DOCTYPE svg PUBLIC "x"><svg></svg>';
    expect(checkFileType('a.svg', Buffer.from(svg)).ok).toBe(true);
  });

  it.each(['a.constructor', 'a.__proto__', 'a.toString'])(
    '%s is not a file type (AD-13)',
    (name) => {
      expect(checkFileType(name, Buffer.from('x'))).toEqual({ ok: false, reason: NOT_SUPPORTED });
    },
  );

  it('AC10 (6.10): refuses Windows, Linux and macOS programs renamed to an accepted type', () => {
    for (const bytes of [
      Buffer.from('MZ\x90\x00'),
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]),
      Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 7, 0]),
      Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0]),
    ]) {
      expect(checkFileType('photo.jpg', bytes)).toEqual({ ok: false, reason: NOT_SUPPORTED });
    }
  });

  it('a normal SVG and normal text files are accepted', () => {
    expect(
      checkFileType(
        'logo.svg',
        Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'),
      ).ok,
    ).toBe(true);
    expect(
      checkFileType(
        'logo.svg',
        Buffer.from('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"><svg/>'),
      ).ok,
    ).toBe(true);
    expect(
      checkFileType('notes.md', Buffer.from('# My brief\nSome <html> mention later is fine')).ok,
    ).toBe(true);
    expect(checkFileType('data.json', Buffer.from('{"a":1}')).ok).toBe(true);
  });
});

describe('draft file names (AD-6)', () => {
  it('AC8 (6.8): a name over 200 characters is shortened to 200, keeping the extension', () => {
    const long = `${'a'.repeat(300)}.docx`;
    const name = cleanFileName(long);
    expect(name).toHaveLength(200);
    expect(name.endsWith('.docx')).toBe(true);
    expect(cleanFileName(`${'b'.repeat(195)}.pdf`)).toBe(`${'b'.repeat(195)}.pdf`);
  });

  it('AC8 (6.8): counts characters, not bytes, and never cuts a character in half', () => {
    const hindi = `${'क'.repeat(250)}.pdf`;
    const name = cleanFileName(Buffer.from(hindi, 'utf8').toString('latin1')); // as multer gives it
    expect(Array.from(name)).toHaveLength(200);
    expect(name.endsWith('.pdf')).toBe(true);
    const emoji = cleanFileName(`${'😀'.repeat(250)}.png`);
    expect(Array.from(emoji)).toHaveLength(200);
    expect(emoji).not.toContain('\uFFFD');
  });

  it('keeps non-English names readable, drops folders and control characters', () => {
    expect(cleanFileName(Buffer.from('शादी का वीडियो.mp4', 'utf8').toString('latin1'))).toBe(
      'शादी का वीडियो.mp4',
    );
    expect(cleanFileName('C:\\Users\\me\\brief.pdf')).toBe('brief.pdf');
    expect(cleanFileName('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(cleanFileName('bad\u0000\u001fname.pdf')).toBe('badname.pdf');
    expect(cleanFileName('')).toBe('file');
  });
});

describe('DraftFilesService download links (AD-6)', () => {
  const jwt = new JwtService({});
  const config = {
    getOrThrow: () => 'x'.repeat(40),
    get: () => 'api/v1',
  } as unknown as ConfigService;
  const prisma = { taskDraftFile: { findUnique: jest.fn() } } as unknown as PrismaService;
  const service = new DraftFilesService(
    prisma,
    {} as DraftIdentityService,
    {} as DraftStorageService,
    jwt,
    config,
  );

  it('AC6 (6.6): a sign-in token, a token for something else or a forged token opens nothing', async () => {
    const signIn = await jwt.signAsync(
      { sub: 'u', fileId: '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f' },
      { secret: 'x'.repeat(40) },
    );
    const otherPurpose = await jwt.signAsync(
      { purpose: 'other', fileId: 'f' },
      { secret: 'x'.repeat(40) },
    );
    for (const token of [
      signIn,
      otherPurpose,
      'not-a-token',
      '',
      undefined,
      ['a'],
      'x'.repeat(5000),
    ]) {
      await expect(service.openByToken(token)).rejects.toThrow(FILE_NOT_FOUND);
    }
    expect(prisma.taskDraftFile.findUnique).not.toHaveBeenCalled();
  });
});

describe('DraftFilesService add: failures (AD-6)', () => {
  const draft = { id: '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f', keyHash: 'h' };
  const config = {
    getOrThrow: () => 'x'.repeat(40),
    get: () => 'api/v1',
  } as unknown as ConfigService;
  const file = { originalname: 'a.pdf', buffer: Buffer.from('%PDF'), size: 4 };

  function setup(createError: Error) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: draft.id }]),
      taskDraftFile: {
        aggregate: jest.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { sizeBytes: 0 } }),
        create: jest.fn().mockRejectedValue(createError),
      },
      taskDraft: { update: jest.fn() },
    };
    const prisma = {
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    const identity = { findCurrent: jest.fn().mockResolvedValue(draft), refreshKey: jest.fn() };
    const storage = {
      save: jest.fn().mockResolvedValue('task-drafts/x/new.pdf'),
      delete: jest.fn(),
    };
    const service = new DraftFilesService(
      prisma,
      identity as unknown as DraftIdentityService,
      storage as unknown as DraftStorageService,
      new JwtService({}),
      config,
    );
    return { service, storage, identity };
  }

  it('AC11 (6.11): if the database fails after the bytes were stored, the bytes are removed and the answer is 503', async () => {
    const { service, storage, identity } = setup(new Error('connection lost'));
    await expect(service.add({}, file, {} as never)).rejects.toMatchObject({
      status: 503,
      message: 'could not save the file, please try again',
    });
    expect(storage.delete).toHaveBeenCalledWith('task-drafts/x/new.pdf');
    expect(identity.refreshKey).not.toHaveBeenCalled();
  });
});
