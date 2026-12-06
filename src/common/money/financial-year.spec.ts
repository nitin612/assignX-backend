import {
  FinancialYearError,
  financialYearOf,
  fyShort,
  parseFinancialYear,
  quarterOf,
} from './financial-year';

const ist = (local: string) => new Date(`${local}+05:30`);

describe('financialYearOf', () => {
  it('splits the year at 1 April 00:00 IST, not at UTC midnight', () => {
    expect(financialYearOf(ist('2026-03-31T23:59:59.999'))).toBe('2025-26');
    expect(financialYearOf(ist('2026-04-01T00:00:00.000'))).toBe('2026-27');
  });

  it('uses IST even though the UTC date is still 31 March', () => {
    // 1 Apr 00:00 IST = 31 Mar 18:30 UTC: a UTC-based calculation would say 2025-26.
    const instant = new Date('2026-03-31T18:30:00Z');
    expect(instant.getUTCMonth()).toBe(2); // March in UTC
    expect(financialYearOf(instant)).toBe('2026-27');
    expect(financialYearOf(new Date('2026-03-31T18:29:59.999Z'))).toBe('2025-26');
  });

  it('handles January–March, the century rollover and other time zones', () => {
    expect(financialYearOf(ist('2027-01-15T12:00:00'))).toBe('2026-27');
    expect(financialYearOf(ist('2099-12-31T12:00:00'))).toBe('2099-00');
    expect(financialYearOf(new Date('2026-03-31T20:00:00Z'), 'UTC')).toBe('2025-26');
  });

  it('rejects invalid dates and time zones', () => {
    expect(() => financialYearOf(new Date('nope'))).toThrow(FinancialYearError);
    expect(() => financialYearOf('2026-04-01' as never)).toThrow('valid Date');
    expect(() => financialYearOf(new Date(), 'Mars/Olympus')).toThrow('Unknown time zone');
  });
});

describe('fyShort / parseFinancialYear', () => {
  it('shortens for invoice numbers', () => {
    expect(fyShort('2026-27')).toBe('26-27');
    expect(fyShort('2099-00')).toBe('99-00');
    expect(fyShort('2000-01')).toBe('00-01');
    // "AX/26-27/000123" fits the 16-character GST invoice-number limit
    expect(`AX/${fyShort('2026-27')}/${String(123).padStart(6, '0')}`).toHaveLength(15);
  });

  it.each(['2026-28', '2026-2027', '26-27', '2026/27', '', 'abcd-ef'])('rejects %p', (fy) => {
    expect(() => parseFinancialYear(fy)).toThrow(FinancialYearError);
  });

  it('rejects non-strings and returns the start year', () => {
    expect(() => fyShort(2026 as never)).toThrow(FinancialYearError);
    expect(parseFinancialYear('2026-27')).toBe(2026);
  });
});

describe('quarterOf', () => {
  it.each([
    ['2026-04-01T00:00:00', 1],
    ['2026-06-30T23:59:59', 1],
    ['2026-07-01T00:00:00', 2],
    ['2026-09-30T23:59:59', 2],
    ['2026-10-01T00:00:00', 3],
    ['2026-12-31T23:59:59', 3],
    ['2027-01-01T00:00:00', 4],
    ['2027-03-31T23:59:59', 4],
  ])('%s IST is Q%p', (local, quarter) => {
    expect(quarterOf(ist(local))).toBe(quarter);
  });

  it('uses IST at the quarter boundary', () => {
    // 1 Jul 00:00 IST = 30 Jun 18:30 UTC
    expect(quarterOf(new Date('2026-06-30T18:30:00Z'))).toBe(2);
    expect(quarterOf(new Date('2026-06-30T18:30:00Z'), 'UTC')).toBe(1);
  });
});
