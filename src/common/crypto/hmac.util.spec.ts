import { createHmac, randomBytes } from 'crypto';
import {
  hashIdentifier,
  hmacSha256Hex,
  loadPepper,
  normalizeIdentifier,
  safeEqualHex,
} from './hmac.util';

describe('hmacSha256Hex', () => {
  it('matches the RFC 4231 test case 2 vector', () => {
    expect(hmacSha256Hex('Jefe', 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
  });

  it('accepts Buffer key and data', () => {
    const key = Buffer.from('k');
    expect(hmacSha256Hex(key, Buffer.from('body'))).toBe(hmacSha256Hex('k', 'body'));
  });
});

describe('safeEqualHex', () => {
  const expected = hmacSha256Hex('secret', 'payload');

  it('accepts an exact lowercase match', () => {
    expect(safeEqualHex(expected, expected)).toBe(true);
  });

  it.each([
    ['a different digest', hmacSha256Hex('secret', 'payload2')],
    ['uppercase hex', expected.toUpperCase()],
    ['too short', expected.slice(0, -2)],
    ['too long', `${expected}00`],
    ['non-hex', `${expected.slice(0, -1)}z`],
    ['empty string', ''],
    ['a number', 123],
    ['undefined', undefined],
    ['an array', [expected]],
  ])('rejects %s', (_label, actual) => {
    expect(safeEqualHex(expected, actual)).toBe(false);
  });
});

describe('loadPepper', () => {
  it('decodes a base64 pepper of at least 32 bytes', () => {
    const raw = randomBytes(48);
    expect(loadPepper(raw.toString('base64')).equals(raw)).toBe(true);
  });

  it('rejects short or missing peppers', () => {
    expect(() => loadPepper(randomBytes(16).toString('base64'))).toThrow('at least 32 bytes');
    expect(() => loadPepper(undefined)).toThrow('at least 32 bytes');
    expect(() => loadPepper('')).toThrow('at least 32 bytes');
  });
});

describe('hashIdentifier', () => {
  const pepper = randomBytes(32);

  it('is a peppered HMAC of the normalised value', () => {
    const expected = createHmac('sha256', pepper)
      .update('hdfc0001234:50100012345678')
      .digest('hex');
    expect(hashIdentifier(pepper, 'HDFC0001234:50100012345678')).toBe(expected);
  });

  it('ignores case and whitespace, so spellings of the same account match', () => {
    expect(hashIdentifier(pepper, ' Ravi@OKHDFC ')).toBe(hashIdentifier(pepper, 'ravi@okhdfc'));
    expect(hashIdentifier(pepper, '5010 0012 3456')).toBe(hashIdentifier(pepper, '501000123456'));
    expect(normalizeIdentifier(' A b\tC ')).toBe('abc');
  });

  it('differs per pepper, so the hash is useless without the secret', () => {
    expect(hashIdentifier(randomBytes(32), 'x')).not.toBe(hashIdentifier(pepper, 'x'));
  });

  it('rejects a short pepper and empty identifiers', () => {
    expect(() => hashIdentifier(randomBytes(31), 'x')).toThrow('at least 32 bytes');
    expect(() => hashIdentifier(pepper, '   ')).toThrow('non-empty string');
    expect(() => hashIdentifier(pepper, undefined as never)).toThrow('non-empty string');
  });
});
