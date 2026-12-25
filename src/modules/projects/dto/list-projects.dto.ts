import { BadRequestException } from '@nestjs/common';

export const LIST_FILTERS = [
  'all',
  'awaiting_payment',
  'in_progress',
  'ready_for_approval',
  'completed',
  'cancelled',
] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];

export const MAX_SEARCH_LENGTH = 100;
export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 50;

export interface ListProjectsQuery {
  filter: ListFilter;
  /** Trimmed. Empty means no search. */
  q: string;
  page: number;
  pageSize: number;
}

const FIELDS = ['filter', 'q', 'page', 'pageSize'] as const;
/** At most 15 digits, so the number is always exact. */
const WHOLE_NUMBER = /^\d{1,15}$/;

/**
 * Reads the query of GET /projects (work spec 5.6 to 5.15) and names every wrong value at once,
 * as { errors: [{ field, reason }] }. It takes the raw query, not a class for the global
 * ValidationPipe, because the pipe names no fields and turns a repeated value into one text.
 * A reason never repeats what was sent, because the search text is private.
 */
export function parseListQuery(query: Record<string, unknown>): ListProjectsQuery {
  const errors = Object.keys(query)
    .filter((name) => !(FIELDS as readonly string[]).includes(name))
    .map((field) => ({ field, reason: 'is not a known field' }));

  const read = <T>(
    field: (typeof FIELDS)[number],
    missing: T,
    reason: string,
    parse: (value: string) => T | undefined,
  ): T => {
    const value = query[field];
    if (value === undefined) return missing;
    const parsed = typeof value === 'string' ? parse(value) : undefined;
    if (parsed !== undefined) return parsed;
    errors.push({ field, reason: typeof value === 'string' ? reason : 'must be sent only once' });
    return missing;
  };
  const wholeNumber = (max: number) => (value: string) => {
    const number = WHOLE_NUMBER.test(value) ? Number(value) : 0;
    return number >= 1 && number <= max ? number : undefined;
  };

  const parsed: ListProjectsQuery = {
    filter: read<ListFilter>(
      'filter',
      'all',
      `must be one of: ${LIST_FILTERS.join(', ')}`,
      (value) => LIST_FILTERS.find((filter) => filter === value),
    ),
    // The database cannot hold the NUL character, so it would fail on it.
    q: read('q', '', `must be text of at most ${MAX_SEARCH_LENGTH} characters`, (value) => {
      const text = value.trim();
      return text.length <= MAX_SEARCH_LENGTH && !text.includes('\0') ? text : undefined;
    }),
    page: read('page', 1, 'must be a whole number, 1 or more', wholeNumber(Infinity)),
    pageSize: read(
      'pageSize',
      DEFAULT_PAGE_SIZE,
      `must be a whole number from 1 to ${MAX_PAGE_SIZE}`,
      wholeNumber(MAX_PAGE_SIZE),
    ),
  };
  if (errors.length > 0) {
    throw new BadRequestException({ message: 'Some fields are not valid', errors });
  }
  return parsed;
}
