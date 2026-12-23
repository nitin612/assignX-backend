import { TaskTiming } from '@prisma/client';

/**
 * Spec 7.9, 7.21 and 7.22 (AD-9): the deadline is an exact moment, worked out in the
 * client's own time zone, as their browser reports it. Both the task form (submit) and the
 * old /work create use these functions, so a task's deadline means the same everywhere.
 * Only Node's built-in Intl time zone data is used.
 */
export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
const HOUR_MS = 60 * 60 * 1000;
const MAX_TIME_ZONE_LENGTH = 64;

/** A calendar day: year, month 1-12, day 1-31. */
export interface LocalDay {
  year: number;
  month: number;
  day: number;
}

export interface Deadline {
  /** The exact moment, stored in projects.deadline_at. */
  at: Date;
  /** The deadline's day as the client sees it, as midnight UTC, stored in projects.deadline_date. */
  date: Date;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/**
 * Spec 7.22: the browser's time zone if it is a real one (returned in its standard spelling,
 * such as "America/New_York"), otherwise India time. Never throws.
 */
export function resolveTimeZone(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_TIME_ZONE;
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_TIME_ZONE_LENGTH) return DEFAULT_TIME_ZONE;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** The wall-clock fields in `timeZone` at the moment `at`. */
function wallClock(at: Date, timeZone: string) {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(timeZone).formatToParts(at)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return parts as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
}

/** How far `timeZone` is ahead of UTC at the moment `at`, in milliseconds. */
function offsetAt(at: Date, timeZone: string): number {
  const w = wallClock(at, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The calendar day it is in `timeZone` at the moment `at`. */
export function localDay(at: Date, timeZone: string): LocalDay {
  const w = wallClock(at, timeZone);
  return { year: w.year, month: w.month, day: w.day };
}

/** `day` plus `days` calendar days (handles month and year ends). */
export function addDays(day: LocalDay, days: number): LocalDay {
  const d = new Date(Date.UTC(day.year, day.month - 1, day.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Midnight UTC of a calendar day: how a DATE column holds it. */
export function dayAsDate(day: LocalDay): Date {
  return new Date(Date.UTC(day.year, day.month - 1, day.day));
}

/** The day of a DATE column value or a "YYYY-MM-DD..." text, or null. */
export function dayOf(value: Date | string | null | undefined): LocalDay | null {
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return {
      year: value.getUTCFullYear(),
      month: value.getUTCMonth() + 1,
      day: value.getUTCDate(),
    };
  }
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return null;
  const day = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  const check = addDays(day, 0);
  return check.year === day.year && check.month === day.month && check.day === day.day ? day : null;
}

/**
 * 23:59:59 on `day` in `timeZone`, as an exact moment. Correct on daylight saving days: the
 * offset is read again at the result, so a change earlier that day is taken into account.
 */
export function endOfLocalDay(day: LocalDay, timeZone: string): Date {
  const wall = Date.UTC(day.year, day.month - 1, day.day, 23, 59, 59);
  let at = wall - offsetAt(new Date(wall), timeZone);
  const corrected = wall - offsetAt(new Date(at), timeZone);
  if (corrected !== at) at = corrected;
  return new Date(at);
}

const DAYS_AFTER: Partial<Record<TaskTiming, number>> = {
  [TaskTiming.TWO_TO_THREE_DAYS]: 3,
  [TaskTiming.WITHIN_A_WEEK]: 7,
};

/**
 * Spec 7.9: "Within 24 hours" is exactly 24 hours after submission; "2 to 3 days" and "Within
 * a week" end at 23:59:59 on the client's day 3 or 7 days after the submission day; "Custom
 * date" ends at 23:59:59 on the chosen day; "No fixed deadline" has none.
 */
export function taskDeadline(
  timing: TaskTiming | null,
  customDate: Date | null,
  timeZone: string,
  now: Date = new Date(),
): Deadline | null {
  if (timing === TaskTiming.WITHIN_24_HOURS) {
    const at = new Date(now.getTime() + 24 * HOUR_MS);
    return { at, date: dayAsDate(localDay(at, timeZone)) };
  }
  if (timing === TaskTiming.CUSTOM_DATE) {
    const day = dayOf(customDate);
    return day ? { at: endOfLocalDay(day, timeZone), date: dayAsDate(day) } : null;
  }
  const days = timing ? DAYS_AFTER[timing] : undefined;
  if (days === undefined) return null; // No fixed deadline
  const day = addDays(localDay(now, timeZone), days);
  return { at: endOfLocalDay(day, timeZone), date: dayAsDate(day) };
}

/**
 * The old /work create: the client picks the deadline's day themselves (`deadlineDate`). The
 * deadline is the end of that day in the client's time zone, or none when no day was sent.
 */
export function chosenDayDeadline(
  deadlineDate: Date | string | null | undefined,
  timeZone: string,
): Deadline | null {
  const day = dayOf(deadlineDate);
  return day ? { at: endOfLocalDay(day, timeZone), date: dayAsDate(day) } : null;
}
