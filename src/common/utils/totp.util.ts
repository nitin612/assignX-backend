import * as crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export class TotpUtil {
  static base32Encode(buffer: Buffer): string {
    let bits = 0;
    let value = 0;
    let output = '';

    for (let i = 0; i < buffer.length; i++) {
      value = (value << 8) | buffer[i];
      bits += 8;

      while (bits >= 5) {
        output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }

    if (bits > 0) {
      output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }

    return output;
  }

  static base32Decode(input: string): Buffer {
    const cleaned = input.toUpperCase().replace(/=+$/, '');
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];

    for (let i = 0; i < cleaned.length; i++) {
      const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
      if (idx === -1) continue;

      value = (value << 5) | idx;
      bits += 5;

      if (bits >= 8) {
        bytes.push((value >>> (bits - 8)) & 255);
        bits -= 8;
      }
    }

    return Buffer.from(bytes);
  }

  static generateSecret(length = 20): string {
    const random = crypto.randomBytes(length);
    return this.base32Encode(random);
  }

  static generateTOTP(secret: string, windowOffset = 0): string {
    const epoch = Math.floor(Date.now() / 1000);
    const counter = Math.floor(epoch / 30) + windowOffset;
    const buf = Buffer.alloc(8);
    buf.writeBigInt64BE(BigInt(counter));

    const key = this.base32Decode(secret);
    const hmac = crypto.createHmac('sha1', key).update(buf).digest();

    const offset = hmac[hmac.length - 1] & 0x0f;
    const code =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);

    return (code % 1000000).toString().padStart(6, '0');
  }

  static verify(secret: string, token: string): boolean {
    if (!token || !secret) return false;
    const cleanToken = token.trim();
    if (!/^\d{6}$/.test(cleanToken)) return false;

    const given = Buffer.from(cleanToken);
    let valid = false;
    for (let offset = -1; offset <= 1; offset++) {
      const expected = Buffer.from(this.generateTOTP(secret, offset));
      // Evaluate every window (no early exit) and compare in constant time.
      if (crypto.timingSafeEqual(expected, given)) valid = true;
    }

    return valid;
  }
}

