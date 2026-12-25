/**
 * Which files a draft accepts (spec 6.3, 6.8, 6.10). No package is used: the type comes from
 * the extension, and the first bytes are checked so a web page or a program renamed to an
 * accepted type is refused. The type the browser sends is never trusted.
 */

export const NOT_SUPPORTED = 'not a supported file type';
export const MAX_FILE_NAME_LENGTH = 200;

/** Spec 6.3: extension -> the content type stored and sent on download. */
export const DRAFT_FILE_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
  rtf: 'application/rtf',
  csv: 'text/csv',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  fig: 'application/octet-stream',
  sketch: 'application/octet-stream',
  ai: 'application/postscript',
  psd: 'image/vnd.adobe.photoshop',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  zip: 'application/zip',
  json: 'application/json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
};

/** Text starts that mean a web page or a script (see startOfText). */
const PAGE_OR_SCRIPT_STARTS = [
  '<!doctype',
  '<html',
  '<head',
  '<body',
  '<meta',
  '<script',
  '<iframe',
  '<?php',
  '<%',
  '#!',
];

/** Byte starts that mean a program: Windows (MZ), Linux (ELF), macOS (Mach-O and fat). */
const PROGRAM_STARTS = [
  Buffer.from('MZ'),
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]),
  Buffer.from([0xfe, 0xed, 0xfa, 0xce]),
  Buffer.from([0xfe, 0xed, 0xfa, 0xcf]),
  Buffer.from([0xce, 0xfa, 0xed, 0xfe]),
  Buffer.from([0xcf, 0xfa, 0xed, 0xfe]),
  Buffer.from([0xca, 0xfe, 0xba, 0xbe]),
];

/** The lower-case extension of a file name, or '' when it has none. */
export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 && dot < fileName.length - 1 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/**
 * The name to store: no folder part, no control characters, at most 200 characters with the
 * extension kept (spec 6.8). Multer reads non-ASCII names as latin1, so they are decoded first.
 */
export function cleanFileName(rawName: string): string {
  let name = rawName;
  const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
  if (!decoded.includes('\uFFFD') && /[^\x00-\x7f]/.test(rawName)) name = decoded;
  name = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (name === '') name = 'file';

  const chars = Array.from(name);
  if (chars.length <= MAX_FILE_NAME_LENGTH) return name;
  const ext = extensionOf(name);
  if (!ext || ext.length >= MAX_FILE_NAME_LENGTH - 1)
    return chars.slice(0, MAX_FILE_NAME_LENGTH).join('');
  const base = Array.from(name.slice(0, name.length - ext.length - 1));
  return `${base.slice(0, MAX_FILE_NAME_LENGTH - ext.length - 1).join('')}.${ext}`;
}

/** Enough to see past a comment at the top of a page. */
const HEAD_BYTES = 4096;

/**
 * The first real text of a file, in lower case: without a BOM, spaces, comments or an XML
 * declaration, any of which can stand before a web page. Dropping the zero bytes also makes
 * UTF-16 text readable here.
 */
function startOfText(head: Buffer): string {
  return head
    .toString('latin1')
    .replace(/^(?:\xef\xbb\xbf|\xff\xfe|\xfe\xff)/, '')
    .replaceAll('\0', '')
    .replace(/^(?:\s+|<!--[^]*?-->|<\?xml[^>]*>)+/i, '')
    .toLowerCase();
}

export type FileTypeCheck =
  { ok: true; extension: string; contentType: string } | { ok: false; reason: string };

/** Spec 6.3 and 6.10. */
export function checkFileType(fileName: string, content: Buffer): FileTypeCheck {
  const extension = extensionOf(fileName);
  // Own names only: "constructor" is not a file type.
  const contentType = Object.prototype.hasOwnProperty.call(DRAFT_FILE_TYPES, extension)
    ? DRAFT_FILE_TYPES[extension]
    : undefined;
  if (!contentType || content.length === 0) return { ok: false, reason: NOT_SUPPORTED };

  const head = content.subarray(0, HEAD_BYTES);
  if (PROGRAM_STARTS.some((sig) => head.subarray(0, sig.length).equals(sig))) {
    return { ok: false, reason: NOT_SUPPORTED };
  }
  const text = startOfText(head);
  if (PAGE_OR_SCRIPT_STARTS.some((start) => text.startsWith(start))) {
    // An SVG may begin with its own doctype; it is still only ever downloaded (spec 6.7).
    if (!(extension === 'svg' && text.startsWith('<!doctype svg'))) {
      return { ok: false, reason: NOT_SUPPORTED };
    }
  }
  return { ok: true, extension, contentType };
}
