import {
  assertCurrency,
  CURRENCY_CODES,
  isCurrency,
  minorUnitExponent,
  SETTLEMENT_CURRENCY,
  UnsupportedCurrencyError,
} from './currencies';
import {
  assertMinor,
  convertMinor,
  fromMinor,
  MoneyError,
  mulBps,
  parseFxRate,
  roundHalfUp,
  roundHalfUpTo,
  toMinor,
  toSafeNumber,
} from './money';

describe('currencies', () => {
  it('lists the seven PRD currencies with exponent 2 and INR as settlement', () => {
    expect(CURRENCY_CODES).toEqual(['INR', 'USD', 'GBP', 'AUD', 'EUR', 'AED', 'CAD']);
    expect(CURRENCY_CODES.map(minorUnitExponent)).toEqual([2, 2, 2, 2, 2, 2, 2]);
    expect(SETTLEMENT_CURRENCY).toBe('INR');
  });

  it('accepts only exact, supported codes', () => {
    expect(isCurrency('GBP')).toBe(true);
    expect(isCurrency('gbp')).toBe(false);
    expect(isCurrency('JPY')).toBe(false);
    expect(isCurrency('toString')).toBe(false); // inherited property, not a currency
    expect(isCurrency(1)).toBe(false);
    expect(() => assertCurrency('USD')).not.toThrow();
  });

  it('rejects bad codes without echoing long or non-string input', () => {
    expect(() => assertCurrency('XYZ')).toThrow('Unsupported currency: "XYZ"');
    expect(() => assertCurrency('<script>alert(1)</script>')).toThrow(
      'Unsupported currency: string',
    );
    expect(() => assertCurrency({})).toThrow('Unsupported currency: object');
    expect(() => minorUnitExponent('JPY' as never)).toThrow(UnsupportedCurrencyError);
  });
});

describe('assertMinor / toSafeNumber', () => {
  it('requires a safe, non-negative integer by default', () => {
    expect(() => assertMinor(0)).not.toThrow();
    expect(() => assertMinor(-1)).toThrow('must not be negative');
    expect(() => assertMinor(-1, { allowNegative: true })).not.toThrow();
    expect(() => assertMinor(1.5)).toThrow(MoneyError);
    expect(() => assertMinor(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyError);
    expect(() => assertMinor('100')).toThrow(MoneyError);
  });

  it('refuses BigInt results that would lose precision as a number', () => {
    expect(toSafeNumber(-5n)).toBe(-5);
    expect(() => toSafeNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow('safe integer range');
    expect(() => toSafeNumber(BigInt(Number.MIN_SAFE_INTEGER) - 1n)).toThrow('safe integer range');
  });
});

describe('roundHalfUp', () => {
  it.each([
    [5n, 2n, 3n], // 2.5 → 3
    [7n, 3n, 2n], // 2.33 → 2
    [8n, 3n, 3n], // 2.67 → 3
    [-5n, 2n, -3n], // -2.5 → -3 (away from zero)
    [5n, -2n, -3n],
    [-5n, -2n, 3n],
    [-7n, 3n, -2n],
    [0n, 7n, 0n],
  ])('%p / %p = %p', (n, d, expected) => {
    expect(roundHalfUp(n, d)).toBe(expected);
  });

  it('rejects division by zero', () => {
    expect(() => roundHalfUp(1n, 0n)).toThrow('Division by zero');
  });

  it('rounds to a step, e.g. TDS to whole rupees', () => {
    expect(roundHalfUpTo(12_350n, 100n)).toBe(12_400n);
    expect(roundHalfUpTo(12_349n, 100n)).toBe(12_300n);
    expect(() => roundHalfUpTo(1n, 0n)).toThrow('step must be positive');
  });
});

describe('mulBps', () => {
  it('takes percentages in basis points, rounding half-up', () => {
    expect(mulBps(100_000, 3_000)).toBe(30_000); // 30% credit cap of ₹1 000
    expect(mulBps(100_005, 3_000)).toBe(30_002); // 30 001.5 → 30 002
    expect(mulBps(99_999, 1_000)).toBe(10_000); // 9 999.9 → 10 000
    expect(mulBps(1_000, 0)).toBe(0);
    expect(mulBps(-100_005, 3_000)).toBe(-30_002);
  });

  it('is exact where float maths is not', () => {
    // 0.07 * 100 in floats is 7.000000000000001; integer maths has no such drift.
    expect(mulBps(10_000, 700)).toBe(700);
    expect(mulBps(Number.MAX_SAFE_INTEGER, 10_000)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('rejects bad inputs', () => {
    expect(() => mulBps(10.5, 100)).toThrow(MoneyError);
    expect(() => mulBps(100, -1)).toThrow('non-negative integer');
    expect(() => mulBps(100, 1.5)).toThrow('non-negative integer');
  });
});

describe('toMinor / fromMinor', () => {
  it.each([
    ['1250.50', 125_050],
    ['1250.5', 125_050],
    ['1250', 125_000],
    ['0.05', 5],
    ['-3', -300],
    [' 7.10 ', 710],
    ['007.00', 700],
  ])('toMinor(%p) = %p', (input, expected) => {
    expect(toMinor(input, 'INR')).toBe(expected);
  });

  it.each(['1.005', '1e3', '1,000', '', '.5', '5.', 'abc', '+5', '--1'])('rejects %p', (input) => {
    expect(() => toMinor(input, 'USD')).toThrow(MoneyError);
  });

  it('rejects non-strings and unsupported currencies', () => {
    expect(() => toMinor(12.5 as never, 'INR')).toThrow('plain decimal string');
    expect(() => toMinor('1', 'JPY' as never)).toThrow(UnsupportedCurrencyError);
    expect(() => toMinor('99999999999999999', 'INR')).toThrow('safe integer range');
  });

  it.each([
    [125_050, '1250.50'],
    [5, '0.05'],
    [0, '0.00'],
    [-300, '-3.00'],
    [-5, '-0.05'],
  ])('fromMinor(%p) = %p', (input, expected) => {
    expect(fromMinor(input, 'INR')).toBe(expected);
  });

  it('round-trips and validates', () => {
    expect(toMinor(fromMinor(987_654_321, 'GBP'), 'GBP')).toBe(987_654_321);
    expect(() => fromMinor(1.5, 'INR')).toThrow(MoneyError);
  });
});

describe('parseFxRate', () => {
  it('scales by 10^8', () => {
    expect(parseFxRate('105.5')).toBe(10_550_000_000n);
    expect(parseFxRate('0.00000001')).toBe(1n);
    expect(parseFxRate('9999999999.99999999')).toBe(999_999_999_999_999_999n);
    expect(parseFxRate('0000000001')).toBe(100_000_000n); // leading zeros don't count as digits
  });

  it('accepts Prisma.Decimal-like values via toFixed(8)', () => {
    const decimal = { toFixed: (dp: number) => (dp === 8 ? '83.12345678' : 'wrong') };
    expect(parseFxRate(decimal)).toBe(8_312_345_678n);
  });

  it.each([['0'], ['0.000000000'], ['-1'], ['1.123456789'], ['12345678901'], ['1e2'], ['']])(
    'rejects %p',
    (rate) => {
      expect(() => parseFxRate(rate)).toThrow(MoneyError);
    },
  );

  it('rejects floats, null and objects without toFixed', () => {
    expect(() => parseFxRate(105.5 as never)).toThrow('positive decimal');
    expect(() => parseFxRate(null as never)).toThrow('positive decimal');
    expect(() => parseFxRate({} as never)).toThrow('positive decimal');
  });
});

describe('convertMinor', () => {
  it('converts foreign minor units to INR paise, rounding once at the end', () => {
    // £19.99 × 105.23456789 = ₹2 103.6390121… → 210 364 paise
    expect(convertMinor(1_999, 'GBP', '105.23456789')).toBe(210_364);
    // $1 000.00 × 83.5 = ₹83 500.00
    expect(convertMinor(100_000, 'USD', '83.5', 'INR')).toBe(8_350_000);
    // half-up at the boundary: 1 cent × 0.5 = 0.5 paise → 1
    expect(convertMinor(1, 'USD', '0.5')).toBe(1);
    expect(convertMinor(-1_999, 'GBP', '105.23456789')).toBe(-210_364);
  });

  it('accepts a Decimal-like rate', () => {
    expect(convertMinor(100, 'AED', { toFixed: () => '22.71000000' })).toBe(2_271);
  });

  it('only allows a rate of 1 for same-currency conversion', () => {
    expect(convertMinor(12_345, 'INR', '1')).toBe(12_345);
    expect(convertMinor(12_345, 'INR', '1.00000000', 'INR')).toBe(12_345);
    expect(() => convertMinor(12_345, 'INR', '83.5')).toThrow('FX rate of 1');
  });

  it('rejects bad amounts, currencies and overflow', () => {
    expect(() => convertMinor(1.5, 'USD', '83')).toThrow(MoneyError);
    expect(() => convertMinor(100, 'JPY' as never, '1')).toThrow(UnsupportedCurrencyError);
    expect(() => convertMinor(Number.MAX_SAFE_INTEGER, 'USD', '83')).toThrow('safe integer range');
  });
});
