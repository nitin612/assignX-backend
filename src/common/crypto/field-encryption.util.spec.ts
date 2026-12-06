import { randomBytes } from 'crypto';
import {
  buildKeyring,
  decryptField,
  encryptField,
  FieldEncryptionError,
  FieldKey,
  keyIdOf,
  loadFieldKey,
} from './field-encryption.util';

const k1: FieldKey = { id: 'k1', key: randomBytes(32) };
const k2: FieldKey = { id: 'k2', key: randomBytes(32) };
const ring = buildKeyring(k1, k2);
const details = JSON.stringify({ ifsc: 'HDFC0001234', accountNumber: '50100012345678' });

/** Replaces one dot-separated part of an encrypted value. */
const withPart = (value: string, index: number, part: string) => {
  const parts = value.split('.');
  parts[index] = part;
  return parts.join('.');
};

describe('encryptField / decryptField', () => {
  it('round-trips, including unicode and empty strings', () => {
    for (const text of [details, 'नमस्ते ₹', '']) {
      expect(decryptField(encryptField(text, k1), ring)).toBe(text);
    }
  });

  it('writes v1.<keyId>.<iv>.<tag>.<ciphertext> with a 12-byte IV and 16-byte tag', () => {
    const [version, keyId, iv, tag, ciphertext] = encryptField(details, k1).split('.');
    expect(version).toBe('v1');
    expect(keyId).toBe('k1');
    expect(Buffer.from(iv, 'base64url')).toHaveLength(12);
    expect(Buffer.from(tag, 'base64url')).toHaveLength(16);
    expect(Buffer.from(ciphertext, 'base64url').toString('utf8')).not.toContain('50100012345678');
  });

  it('uses a fresh random IV every time', () => {
    const a = encryptField(details, k1);
    const b = encryptField(details, k1);
    expect(a).not.toBe(b);
    expect(a.split('.')[2]).not.toBe(b.split('.')[2]);
  });

  it('picks the key by id, so old rows stay readable after rotation', () => {
    const old = encryptField(details, k1);
    const current = encryptField(details, k2);
    expect(keyIdOf(old)).toBe('k1');
    expect(keyIdOf(current)).toBe('k2');
    expect(decryptField(old, ring)).toBe(details);
    expect(decryptField(current, ring)).toBe(details);
  });

  it('fails when the key id is not in the keyring', () => {
    const value = encryptField(details, { id: 'k9', key: randomBytes(32) });
    expect(() => decryptField(value, ring)).toThrow('No encryption key with id "k9"');
  });

  it('detects tampering with the ciphertext, tag or IV', () => {
    const value = encryptField(details, k1);
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, 'base64url');
      buf[0] ^= 1;
      return buf.toString('base64url');
    };
    for (const index of [2, 3, 4]) {
      const tampered = withPart(value, index, flip(value.split('.')[index]));
      expect(() => decryptField(tampered, ring)).toThrow('Could not decrypt value');
    }
  });

  it('fails with a key that has the right id but wrong bytes', () => {
    const value = encryptField(details, k1);
    expect(() => decryptField(value, buildKeyring({ id: 'k1', key: randomBytes(32) }))).toThrow(
      'Could not decrypt value',
    );
  });

  it('binds the ciphertext to its AAD context', () => {
    const value = encryptField(details, k1, 'doer_payout_accounts:doer-1');
    expect(decryptField(value, ring, 'doer_payout_accounts:doer-1')).toBe(details);
    expect(() => decryptField(value, ring, 'doer_payout_accounts:doer-2')).toThrow(
      'Could not decrypt value',
    );
    expect(() => decryptField(value, ring)).toThrow('Could not decrypt value');
  });

  it('never puts the input in error messages', () => {
    const secretish = 'v1.k1.SECRET-ACCOUNT-50100012345678';
    let error: unknown;
    try {
      decryptField(secretish, ring);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(FieldEncryptionError);
    expect((error as Error).message).not.toContain('50100012345678');
  });

  it.each([
    ['too few parts', 'v1.k1.aaaa'],
    ['too many parts', `${encryptField('x', k1)}.extra`],
    ['wrong version', withPart(encryptField('x', k1), 0, 'v2')],
    ['bad key id', withPart(encryptField('x', k1), 1, 'k 1')],
    ['short IV', withPart(encryptField('x', k1), 2, 'AAAA')],
    ['short tag', withPart(encryptField('x', k1), 3, 'AAAA')],
    ['non-base64url ciphertext', withPart(encryptField('x', k1), 4, '+/=')],
    ['not a string', 42],
  ])('rejects a malformed value: %s', (_label, value) => {
    expect(() => decryptField(value as string, ring)).toThrow('Malformed encrypted value');
    expect(() => keyIdOf(value as string)).toThrow(FieldEncryptionError);
  });

  it('refuses bad keys, key ids and non-string plaintext', () => {
    expect(() => encryptField('x', { id: 'k1', key: randomBytes(16) })).toThrow('exactly 32 bytes');
    expect(() => encryptField('x', { id: 'bad.id', key: randomBytes(32) })).toThrow('key id');
    expect(() => encryptField(123 as never, k1)).toThrow('Only strings');
  });
});

describe('loadFieldKey / buildKeyring', () => {
  it('loads a base64 32-byte key with its id', () => {
    const raw = randomBytes(32);
    const key = loadFieldKey(raw.toString('base64'), 'k1');
    expect(key.id).toBe('k1');
    expect(key.key.equals(raw)).toBe(true);
  });

  it('rejects wrong lengths, missing values and bad ids', () => {
    expect(() => loadFieldKey(randomBytes(31).toString('base64'), 'k1')).toThrow(
      'exactly 32 bytes',
    );
    expect(() => loadFieldKey(undefined, 'k1')).toThrow('exactly 32 bytes');
    expect(() => loadFieldKey(randomBytes(32).toString('base64'), undefined)).toThrow('key id');
    expect(() => loadFieldKey(randomBytes(32).toString('base64'), 'x'.repeat(33))).toThrow(
      'key id',
    );
  });

  it('rejects duplicate ids and invalid keys in a keyring', () => {
    expect(() => buildKeyring(k1, { id: 'k1', key: randomBytes(32) })).toThrow('Duplicate');
    expect(() => buildKeyring({ id: 'k3', key: Buffer.alloc(8) })).toThrow('exactly 32 bytes');
  });
});
