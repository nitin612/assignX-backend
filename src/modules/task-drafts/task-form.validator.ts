import { ProjectUrgency, TaskCategory, TaskTiming } from '@prisma/client';
import {
  AGREEMENT_FIELDS,
  AGREEMENT_VERSION_MAX_LENGTH,
  CategoryRule,
  DESCRIPTION_MAX_LENGTH,
  DESCRIPTION_MIN_LENGTH,
  DRAFT_CHANGE_FIELDS,
  EXTRA_NOTES_MAX_LENGTH,
  LINK_MAX_LENGTH,
  NUMBER_MAX,
  NUMBER_MIN,
  NUMBER_TEXT_MAX_LENGTH,
  QuestionRule,
  TIMING_BY_FORM_VALUE,
  URGENCY_BY_FORM_VALUE,
  categoriesForQuestion,
  categoryRuleByCategory,
  categoryRuleBySlug,
} from './task-form.catalog';

/** field is "description", "answers.tone", "agreement.accepted", ... */
export type FieldError = { field: string; reason: string };

/**
 * A change sent by the form while saving (the PATCH body of AD-5), as received.
 * Values use the form's own names: category "writing", timing "24h", urgency "express".
 * null or "" clears a field.
 */
export type DraftChangeInput = Record<string, unknown>;

/** A saved draft, as stored in task_drafts, checked before it becomes a task. */
export interface DraftValues {
  category: TaskCategory | null;
  description: string | null;
  answers: unknown;
  extraNotes: string | null;
  timing: TaskTiming | null;
  customDate: Date | string | null;
  urgency: ProjectUrgency | null;
  termsAcceptedAt: Date | null;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const WHOLE_NUMBER_TEXT = /^\d+$/;
const LINK_PATTERN = /^https?:\/\/\S+$/i;

/** Spec 4.2 */
function trimmedLength(value: string): number {
  return value.trim().length;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** null, undefined, "", "   " and [] all mean "no answer". */
function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** Spec 5.7: a real calendar date written as YYYY-MM-DD. Returns [y, m, d] or null. */
function parseCalendarDate(value: string): [number, number, number] | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return [y, m, d];
}

/**
 * Spec 4.5: a day has ended everywhere in the world once it has ended at UTC-12,
 * which is 12:00 UTC on the next day.
 */
export function isCustomDatePast(ymd: [number, number, number], now: Date): boolean {
  const [y, m, d] = ymd;
  const endEverywhere = Date.UTC(y, m - 1, d + 1, 12, 0, 0, 0);
  return now.getTime() >= endEverywhere;
}

/** The last day that ends before the year 10000 in every time zone; later ones cannot be saved. */
const LAST_DATE = Date.UTC(9999, 11, 30);

function checkText(field: string, value: unknown, maxLength: number, errors: FieldError[]): void {
  if (value === null || value === undefined) return;
  if (typeof value !== 'string') {
    errors.push({ field, reason: 'must be text' });
    return;
  }
  if (trimmedLength(value) > maxLength) {
    errors.push({ field, reason: `must be at most ${maxLength} characters` });
  }
}

/**
 * Checks one answer's kind, options and length (spec 5.2, 5.5 and 5.7).
 * With `full`, also checks the number range and link format (spec 5.3 and 5.4).
 */
function checkAnswerValue(
  question: QuestionRule,
  value: unknown,
  full: boolean,
  errors: FieldError[],
): void {
  const field = `answers.${question.key}`;
  if (value === null || value === undefined) return;

  switch (question.kind) {
    case 'text':
      checkText(field, value, question.maxLength!, errors);
      return;

    case 'link':
      if (typeof value !== 'string') {
        errors.push({ field, reason: 'must be text' });
        return;
      }
      if (trimmedLength(value) > LINK_MAX_LENGTH) {
        errors.push({ field, reason: `must be at most ${LINK_MAX_LENGTH} characters` });
        return;
      }
      if (full && value.trim() !== '' && !LINK_PATTERN.test(value.trim())) {
        errors.push({ field, reason: 'must be a web address starting with http:// or https://' });
      }
      return;

    case 'oneOf':
      if (typeof value !== 'string') {
        errors.push({ field, reason: 'must be one option' });
        return;
      }
      if (value.trim() !== '' && !question.options!.includes(value.trim())) {
        errors.push({ field, reason: `must be one of: ${question.options!.join(', ')}` });
      }
      return;

    case 'anyOf': {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
        errors.push({ field, reason: 'must be a list of options' });
        return;
      }
      const picked = (value as string[]).map((v) => v.trim());
      const unknown = picked.filter((v) => !question.options!.includes(v));
      if (unknown.length > 0) {
        errors.push({ field, reason: `must only contain: ${question.options!.join(', ')}` });
        return;
      }
      if (new Set(picked).size !== picked.length) {
        errors.push({ field, reason: 'must not repeat an option' });
      }
      return;
    }

    case 'number': {
      let text: string;
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          errors.push({ field, reason: 'must be a number' });
          return;
        }
        text = String(value);
      } else if (typeof value === 'string') {
        if (value.trim().length > NUMBER_TEXT_MAX_LENGTH) {
          errors.push({ field, reason: 'must be a number' });
          return;
        }
        text = value.trim();
      } else {
        errors.push({ field, reason: 'must be a number' });
        return;
      }
      if (full && text !== '') {
        const n = Number(text);
        if (!WHOLE_NUMBER_TEXT.test(text) || n < NUMBER_MIN || n > NUMBER_MAX) {
          errors.push({
            field,
            reason: `must be a whole number from ${NUMBER_MIN.toLocaleString('en-US')} to ${NUMBER_MAX.toLocaleString('en-US')}`,
          });
        }
      }
      return;
    }
  }
}

/** Checks the answers object against one category (spec 5.1, 5.8 and 5.9). */
function checkAnswers(
  answers: unknown,
  rule: CategoryRule | null,
  full: boolean,
  errors: FieldError[],
): void {
  if (answers === null || answers === undefined) return;
  if (!isPlainObject(answers)) {
    errors.push({ field: 'answers', reason: 'must be an object of answers keyed by question' });
    return;
  }

  for (const [key, value] of Object.entries(answers)) {
    const field = `answers.${key}`;
    const question = rule?.questions.find((q) => q.key === key);
    if (question) {
      checkAnswerValue(question, value, full, errors);
      continue;
    }
    if (isEmpty(value)) continue; // an empty answer is the same as no answer
    if (categoriesForQuestion(key).length === 0) {
      errors.push({ field, reason: 'is not a question on the form' });
    } else if (!rule) {
      errors.push({ field, reason: 'choose a category before answering its questions' });
    } else {
      errors.push({ field, reason: `is not a question for ${rule.label}` });
    }
  }

  if (full && rule) {
    for (const question of rule.questions) {
      if (question.required && isEmpty(answers[question.key])) {
        errors.push({
          field: `answers.${question.key}`,
          reason: question.kind === 'anyOf' ? 'pick at least one option' : 'is required',
        });
      }
    }
  }
}

function checkAgreementChange(value: unknown, errors: FieldError[]): void {
  if (value === null || value === undefined) return;
  if (!isPlainObject(value)) {
    errors.push({
      field: 'agreement',
      reason: 'must be an object with accepted, termsVersion and refundPolicyVersion',
    });
    return;
  }
  for (const key of Object.keys(value)) {
    if (!(AGREEMENT_FIELDS as readonly string[]).includes(key)) {
      errors.push({ field: `agreement.${key}`, reason: 'is not a field of the agreement' });
    }
  }
  if (typeof value.accepted !== 'boolean') {
    errors.push({ field: 'agreement.accepted', reason: 'must be true or false' });
  }
  checkText('agreement.termsVersion', value.termsVersion, AGREEMENT_VERSION_MAX_LENGTH, errors);
  checkText(
    'agreement.refundPolicyVersion',
    value.refundPolicyVersion,
    AGREEMENT_VERSION_MAX_LENGTH,
    errors,
  );
}

function checkFormValue(
  field: string,
  value: unknown,
  allowed: Readonly<Record<string, unknown>>,
  errors: FieldError[],
): void {
  if (value === null || value === undefined) return;
  if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(allowed, value)) {
    errors.push({ field, reason: `must be one of: ${Object.keys(allowed).join(', ')}` });
  }
}

/**
 * Light check used while saving a draft (spec 3.8). Checks the kind of each value,
 * the lists of categories and options, that each answer belongs to the category,
 * and text lengths. It does not check required fields, the number range, the link
 * format or whether a custom date is past. Returns every error found.
 *
 * `category` is the draft's saved category. If the change holds a category, its
 * answers are checked against the new one.
 */
export function checkDraftChange(
  category: TaskCategory | null,
  change: DraftChangeInput,
): FieldError[] {
  const errors: FieldError[] = [];

  if (!isPlainObject(change)) {
    return [{ field: 'body', reason: 'must be an object' }];
  }

  for (const key of Object.keys(change)) {
    if (!(DRAFT_CHANGE_FIELDS as readonly string[]).includes(key)) {
      errors.push({ field: key, reason: 'is not a field of the task form' });
    }
  }

  let rule: CategoryRule | null = category ? (categoryRuleByCategory(category) ?? null) : null;
  let categoryValid = true;
  if ('category' in change) {
    const value = change.category;
    if (value === null || value === '') {
      rule = null;
    } else if (typeof value === 'string' && categoryRuleBySlug(value)) {
      rule = categoryRuleBySlug(value)!;
    } else {
      categoryValid = false;
      errors.push({
        field: 'category',
        reason: 'must be one of: writing, design, creative, it, ai, marketing, research, other',
      });
    }
  }

  checkText('description', change.description, DESCRIPTION_MAX_LENGTH, errors);
  checkText('extraNotes', change.extraNotes, EXTRA_NOTES_MAX_LENGTH, errors);
  checkFormValue('timing', change.timing, TIMING_BY_FORM_VALUE, errors);
  checkFormValue('urgency', change.urgency, URGENCY_BY_FORM_VALUE, errors);

  const customDate = change.customDate;
  if (customDate !== null && customDate !== undefined && customDate !== '') {
    if (typeof customDate !== 'string' || !parseCalendarDate(customDate)) {
      errors.push({ field: 'customDate', reason: 'must be a real date written as YYYY-MM-DD' });
    }
  }

  checkAgreementChange(change.agreement, errors);

  // With an unknown category we cannot tell which questions belong to it.
  if (categoryValid) {
    checkAnswers(change.answers, rule, false, errors);
  }

  return errors;
}

/**
 * Full check used before a draft becomes a task (spec 4.1 to 4.5 and 5.1 to 5.9).
 * Everything the light check does, plus required fields, description length,
 * number range, link format, the agreement and a custom date not in the past.
 * Returns every error found.
 */
export function checkForSubmit(draft: DraftValues, now: Date = new Date()): FieldError[] {
  const errors: FieldError[] = [];

  const rule = draft.category ? categoryRuleByCategory(draft.category) : undefined;
  if (!draft.category) {
    errors.push({ field: 'category', reason: 'is required' });
  } else if (!rule) {
    errors.push({ field: 'category', reason: 'is not a known category' });
  }

  const description = draft.description ?? '';
  const minLength = rule?.descriptionMinLength ?? DESCRIPTION_MIN_LENGTH;
  if (trimmedLength(description) === 0) {
    errors.push({ field: 'description', reason: 'is required' });
  } else {
    const length = trimmedLength(description);
    if (length < minLength || length > DESCRIPTION_MAX_LENGTH) {
      errors.push({
        field: 'description',
        reason: `must be ${minLength} to ${DESCRIPTION_MAX_LENGTH.toLocaleString('en-US')} characters`,
      });
    }
  }

  checkText('extraNotes', draft.extraNotes, EXTRA_NOTES_MAX_LENGTH, errors);

  if (!draft.timing) {
    errors.push({ field: 'timing', reason: 'is required' });
  }
  if (!draft.urgency) {
    errors.push({ field: 'urgency', reason: 'is required' });
  }

  if (draft.timing === TaskTiming.CUSTOM_DATE) {
    const ymd = toYmd(draft.customDate);
    if (draft.customDate === null || draft.customDate === '') {
      errors.push({ field: 'customDate', reason: 'is required when the timing is a custom date' });
    } else if (!ymd) {
      errors.push({ field: 'customDate', reason: 'must be a real date written as YYYY-MM-DD' });
    } else if (isCustomDatePast(ymd, now)) {
      errors.push({ field: 'customDate', reason: 'must not be in the past' });
    } else if (Date.UTC(ymd[0], ymd[1] - 1, ymd[2]) > LAST_DATE) {
      errors.push({ field: 'customDate', reason: 'is too far in the future' });
    }
  }

  if (!draft.termsAcceptedAt) {
    errors.push({
      field: 'agreement',
      reason: 'the Terms of Service and Refund Policy must be accepted',
    });
  }

  if (rule) {
    checkAnswers(draft.answers ?? {}, rule, true, errors);
  }

  return errors;
}

/** A stored date column comes back as a Date at UTC midnight. */
function toYmd(value: Date | string | null): [number, number, number] | null {
  if (value === null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return [value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate()];
  }
  return parseCalendarDate(value);
}
