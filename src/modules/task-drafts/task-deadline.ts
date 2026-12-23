import { TaskTiming } from '@prisma/client';

/**
 * Spec 7.9 / assumption A9: the deadline is worked out from the day of submission in India
 * time (Asia/Kolkata, UTC+05:30, no daylight saving). The result is a calendar date, stored
 * in a DATE column, so it is returned as midnight UTC of that day.
 */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const DAYS_AFTER: Partial<Record<TaskTiming, number>> = {
  [TaskTiming.WITHIN_24_HOURS]: 1,
  [TaskTiming.TWO_TO_THREE_DAYS]: 3,
  [TaskTiming.WITHIN_A_WEEK]: 7,
};

/** The calendar day it is in India at `now`, as midnight UTC of that day. */
export function indiaToday(now: Date): Date {
  const india = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate()));
}

export function taskDeadline(
  timing: TaskTiming | null,
  customDate: Date | null,
  now: Date = new Date(),
): Date | null {
  if (timing === TaskTiming.CUSTOM_DATE) return customDate;
  const days = timing ? DAYS_AFTER[timing] : undefined;
  if (days === undefined) return null; // No fixed deadline
  return new Date(indiaToday(now).getTime() + days * DAY_MS);
}
