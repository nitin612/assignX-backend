import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * AES-256-GCM field encryption (PAY-02) for data that must be readable again later, such as a
 * doer's bank account or UPI details (PAY-17). Never use it for passwords or tokens: hash those.
 *
 * Output format, one string that fits a TEXT column:
 *
 *   v1.<keyId>.<iv>.<authTag>.<ciphertext>        (iv, tag, ciphertext are base64url)
 *
 * - keyId: which key encrypted it, so keys can be rotated while old rows stay readable.
 * - iv: 12 random bytes, new for every call, so the same input never encrypts the same way twice.
 * - authTag: 16 bytes. Any change to the stored value (or to the AAD) makes decryption fail.
 * - aad (optional): context the ciphertext is bound to, e.g. `doer_payout_accounts:<doerId>`.
 *   It is not stored; the same value must be passed to decrypt. This stops a ciphertext copied
 *   from one doer's row from decrypting on another's.
 */

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export interface FieldKey {
  id: string;
  key: Buffer;
}

/** Keys by id. Must contain every key id still present in stored data. */
export type FieldKeyring = ReadonlyMap<string, Buffer>;

export class FieldEncryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FieldEncryptionError';
  }
}

function assertKey(key: unknown): asserts key is Buffer {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new FieldEncryptionError(`Encryption key must be exactly ${KEY_BYTES} bytes`);
  }
}

function assertKeyId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !KEY_ID_PATTERN.test(id)) {
    throw new FieldEncryptionError('Encryption key id must be 1-32 characters of A-Z a-z 0-9 _ -');
  }
}

/** Builds a FieldKey from PAYMENTS_ENCRYPTION_KEY (base64, 32 bytes) and PAYMENTS_ENCRYPTION_KEY_ID. */
export function loadFieldKey(base64Key: string | undefined, keyId: string | undefined): FieldKey {
  assertKeyId(keyId);
  const key = typeof base64Key === 'string' ? Buffer.from(base64Key, 'base64') : undefined;
  assertKey(key);
  return { id: keyId, key };
}

/** Keyring with the current key plus any retired keys still needed to read old rows. */
export function buildKeyring(...keys: FieldKey[]): FieldKeyring {
  const ring = new Map<string, Buffer>();
  for (const { id, key } of keys) {
    assertKeyId(id);
    assertKey(key);
    if (ring.has(id)) {
      throw new FieldEncryptionError(`Duplicate encryption key id: ${id}`);
    }
    ring.set(id, key);
  }
  return ring;
}

export function encryptField(plaintext: string, fieldKey: FieldKey, aad?: string): string {
  if (typeof plaintext !== 'string') {
    throw new FieldEncryptionError('Only strings can be encrypted');
  }
  assertKeyId(fieldKey.id);
  assertKey(fieldKey.key);

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, fieldKey.key, iv, { authTagLength: TAG_BYTES });
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [VERSION, fieldKey.id, iv, tag, ciphertext]
    .map((part) => (Buffer.isBuffer(part) ? part.toString('base64url') : part))
    .join('.');
}

/** Key id embedded in an encrypted value, e.g. to find rows that still need re-encrypting. */
export function keyIdOf(encrypted: string): string {
  return parse(encrypted).keyId;
}

/**
 * Decrypts a value produced by encryptField. Every failure (unknown key, tampering, wrong AAD,
 * malformed input) throws the same generic error, and never includes the input in the message.
 */
export function decryptField(encrypted: string, keyring: FieldKeyring, aad?: string): string {
  const { keyId, iv, tag, ciphertext } = parse(encrypted);
  const key = keyring.get(keyId);
  if (!key) {
    throw new FieldEncryptionError(`No encryption key with id "${keyId}"`);
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'));
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new FieldEncryptionError('Could not decrypt value');
  }
}

function parse(encrypted: string): { keyId: string; iv: Buffer; tag: Buffer; ciphertext: Buffer } {
  const parts = typeof encrypted === 'string' ? encrypted.split('.') : [];
  const [version, keyId, iv, tag, ciphertext] = parts;
  const decoded = [iv, tag, ciphertext].map((p) =>
    typeof p === 'string' && /^[A-Za-z0-9_-]*$/.test(p) ? Buffer.from(p, 'base64url') : null,
  );
  const [ivBuf, tagBuf, ctBuf] = decoded;
  if (
    parts.length !== 5 ||
    version !== VERSION ||
    !KEY_ID_PATTERN.test(keyId) ||
    ivBuf?.length !== IV_BYTES ||
    tagBuf?.length !== TAG_BYTES ||
    !ctBuf
  ) {
    throw new FieldEncryptionError('Malformed encrypted value');
  }
  return { keyId, iv: ivBuf, tag: tagBuf, ciphertext: ctBuf };
}
