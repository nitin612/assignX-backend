import { MoneyError } from '../../../common/money/money';
import { computeCreditsApplication } from './credits.calculator';

const run = (quoteMinor: number, quoteInrPaise: number, balancePaise: number, capBps = 3000) =>
  computeCreditsApplication({ quoteMinor, quoteInrPaise, balancePaise, capBps });

describe('computeCreditsApplication', () => {
  describe('INR quote (1 minor = 1 paise)', () => {
    it('caps credits at 30% of the quote when the balance is bigger', () => {
      expect(run(1_250_000, 1_250_000, 900_000)).toEqual({
        creditsMinor: 375_000,
        creditsPaise: 375_000,
        payableMinor: 875_000,
      });
    });

    it('uses the whole balance when it is below the cap', () => {
      expect(run(1_250_000, 1_250_000, 50_000)).toEqual({
        creditsMinor: 50_000,
        creditsPaise: 50_000,
        payableMinor: 1_200_000,
      });
    });

    it('floors the cap, so credits never exceed 30%', () => {
      // 30% of 1 003 paise = 300.9 -> 300
      expect(run(1_003, 1_003, 10_000).creditsMinor).toBe(300);
    });

    it('applies nothing when the balance is zero', () => {
      expect(run(1_000, 1_000, 0)).toEqual({
        creditsMinor: 0,
        creditsPaise: 0,
        payableMinor: 1_000,
      });
    });

    it('applies nothing when the cap is 0 (credits switched off)', () => {
      expect(run(1_000, 1_000, 5_000, 0)).toEqual({
        creditsMinor: 0,
        creditsPaise: 0,
        payableMinor: 1_000,
      });
    });

    it('can cover the whole quote when the cap is 100%', () => {
      expect(run(1_000, 1_000, 5_000, 10_000)).toEqual({
        creditsMinor: 1_000,
        creditsPaise: 1_000,
        payableMinor: 0,
      });
    });
  });

  describe('foreign-currency quote', () => {
    // $100.00 (10 000 cents) worth ₹8 500.00 (850 000 paise): 1 cent = 85 paise.
    it("converts the balance at the quote's own rate and caps at 30%", () => {
      expect(run(10_000, 850_000, 10_000_000)).toEqual({
        creditsMinor: 3_000,
        creditsPaise: 255_000,
        payableMinor: 7_000,
      });
    });

    it('rounds the balance conversion down and the deduction up, never beyond the balance', () => {
      // ₹100.00 balance = 10 000 paise -> 10 000 / 85 = 117.6 cents -> 117 cents granted.
      // Deduct ceil(117 × 85) = 9 945 paise, within the balance.
      const r = run(10_000, 850_000, 10_000);
      expect(r.creditsMinor).toBe(117);
      expect(r.creditsPaise).toBe(9_945);
      expect(r.creditsPaise).toBeLessThanOrEqual(10_000);
    });

    it('rounds the deduction up when the rate does not divide evenly', () => {
      // Quote 10 minor units = 845 paise (1 unit = 84.5 paise); cap = 3 units = 253.5 -> 254 paise.
      const r = run(10, 845, 100_000, 3_000);
      expect(r.creditsMinor).toBe(3);
      expect(r.creditsPaise).toBe(254);
    });
  });

  describe('safety', () => {
    it('returns no credits for a zero quote instead of dividing by zero', () => {
      expect(run(0, 0, 1_000)).toEqual({ creditsMinor: 0, creditsPaise: 0, payableMinor: 0 });
      expect(run(1_000, 0, 1_000)).toEqual({
        creditsMinor: 0,
        creditsPaise: 0,
        payableMinor: 1_000,
      });
    });

    it('does not overflow on large amounts (BigInt intermediates)', () => {
      const r = run(2_000_000_000, 2_000_000_000, 2_000_000_000);
      expect(r.creditsMinor).toBe(600_000_000);
      expect(r.payableMinor).toBe(1_400_000_000);
    });

    it('rejects negative, fractional or unsafe inputs', () => {
      expect(() => run(-1, 1, 1)).toThrow(MoneyError);
      expect(() => run(1.5, 1, 1)).toThrow(MoneyError);
      expect(() => run(100, 100, -5)).toThrow(MoneyError);
      expect(() => run(100, 100, 5, 10_001)).toThrow(MoneyError);
      expect(() => run(100, 100, Number.MAX_SAFE_INTEGER + 2)).toThrow(MoneyError);
    });

    it('invariants hold across many combinations', () => {
      const quotes: [number, number][] = [
        [1_000, 1_000],
        [9_999, 123_457],
        [10_000, 850_000],
        [333, 29_999],
        [1_250_000, 1_250_000],
      ];
      for (const [q, qi] of quotes) {
        for (const balance of [0, 1, 7, 99, 5_000, 123_456, 9_999_999]) {
          for (const cap of [0, 1, 1_000, 2_500, 3_000]) {
            const r = run(q, qi, balance, cap);
            expect(r.creditsMinor).toBeLessThanOrEqual(Math.floor((q * cap) / 10_000));
            expect(r.creditsPaise).toBeLessThanOrEqual(balance);
            expect(r.payableMinor + r.creditsMinor).toBe(q);
            // Deducted paise are worth at least the credits granted.
            expect(r.creditsPaise * q).toBeGreaterThanOrEqual(r.creditsMinor * qi);
          }
        }
      }
    });
  });
});
