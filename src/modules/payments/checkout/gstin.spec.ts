import { BadRequestException } from '@nestjs/common';
import { gstinCheckChar, isValidGstin, normaliseAndValidateGstin } from './gstin';

describe('GSTIN validation', () => {
  it.each(['29AAGCB7383J1Z4', '27AAPFU0939F1ZV', '24AAACC1206D1ZM'])(
    'accepts the real-format GSTIN %s',
    (gstin) => {
      expect(isValidGstin(gstin)).toBe(true);
    },
  );

  it('computes the check character', () => {
    expect(gstinCheckChar('29AAGCB7383J1Z')).toBe('4');
  });

  it.each([
    ['wrong check character', '29AAGCB7383J1Z5'],
    ['too short', '29AAGCB7383J1Z'],
    ['too long', '29AAGCB7383J1Z44'],
    ['state code 00', '00AAGCB7383J1Z4'],
    ['state code 40', '40AAGCB7383J1Z4'],
    ['14th char not Z', '29AAGCB7383J1X4'],
    ['lower case is not normalised by isValidGstin', '29aagcb7383j1z4'],
    ['letters where digits belong', '29AAGCBA383J1Z4'],
  ])('rejects: %s', (_label, gstin) => {
    expect(isValidGstin(gstin)).toBe(false);
  });

  describe('normaliseAndValidateGstin', () => {
    it('trims and upper-cases', () => {
      expect(normaliseAndValidateGstin('  29aagcb7383j1z4 ')).toBe('29AAGCB7383J1Z4');
    });

    it.each([undefined, null, '', '   '])('treats %p as "no GSTIN"', (v) => {
      expect(normaliseAndValidateGstin(v)).toBeNull();
    });

    it('throws 400 for an invalid GSTIN', () => {
      expect(() => normaliseAndValidateGstin('29AAGCB7383J1Z5')).toThrow(BadRequestException);
    });
  });
});
