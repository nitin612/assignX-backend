/**
 * Indian financial year helpers (PAY-02, spec rule M8).
 *
 * The FY runs 1 April – 31 March and is always evaluated in Asia/Kolkata, never in the server's
 * timezone: a payment at 31 Mar 23:59 IST (= 18:29 UTC) belongs to the old FY, and one at
 * 1 Apr 00:00 IST (= 31 Mar 18:30 UTC) to the new one. Invoice series and cumulative TDS totals
 * are keyed by the FY string, so getting this wrong means a wrong invoice number or wrong TDS.
 */

export const FY_TIME_ZONE = 'Asia/Kolkata';

/** Long form stored in the DB: "2026-27". */
export type FinancialYear = string;

export class FinancialYearError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FinancialYearError';
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: 'numeric',
      });
    } catch {
      throw new FinancialYearError(`Unknown time zone: ${timeZone}`);
    }
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Calendar year and month (1–12) of `date` as seen in `timeZone`. */
function localYearMonth(date: Date, timeZone: string): { year: number; month: number } {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new FinancialYearError('A valid Date is required');
  }
  let year = 0;
  let month = 0;
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type === 'year') year = Number(part.value);
    if (part.type === 'month') month = Number(part.value);
  }
  return { year, month };
}

function startYearOf(date: Date, timeZone: string): number {
  const { year, month } = localYearMonth(date, timeZone);
  return month >= 4 ? year : year - 1;
}

function formatFinancialYear(startYear: number): FinancialYear {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** financialYearOf(new Date('2026-04-01T00:00:00+05:30')) === '2026-27' */
export function financialYearOf(date: Date, timeZone: string = FY_TIME_ZONE): FinancialYear {
  return formatFinancialYear(startYearOf(date, timeZone));
}

/** Validates a long-form FY ("2026-27") and returns its start year (2026). */
export function parseFinancialYear(fy: FinancialYear): number {
  const match = typeof fy === 'string' ? /^(\d{4})-(\d{2})$/.exec(fy) : null;
  if (!match || Number(match[2]) !== (Number(match[1]) + 1) % 100) {
    throw new FinancialYearError('Financial year must look like "2026-27"');
  }
  return Number(match[1]);
}

/** Short form used in invoice numbers: fyShort('2026-27') === '26-27'. */
export function fyShort(fy: FinancialYear): string {
  const startYear = parseFinancialYear(fy);
  return `${String(startYear % 100).padStart(2, '0')}-${fy.slice(5)}`;
}

/**
 * FY quarter (1–4) of `date` in `timeZone`: Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar.
 * These are the quarters TDS returns and Form 16A certificates use.
 */
export function quarterOf(date: Date, timeZone: string = FY_TIME_ZONE): 1 | 2 | 3 | 4 {
  const { month } = localYearMonth(date, timeZone);
  // Shift so April is month 0, then integer-bucket into threes (no division on money here).
  const fyMonth = (month + 8) % 12;
  return (Math.floor(fyMonth / 3) + 1) as 1 | 2 | 3 | 4;
}
