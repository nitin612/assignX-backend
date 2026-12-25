import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { CHANGE_DRAFT_BODY } from '../../task-drafts/dto/draft.swagger';

const { description, answers, extraNotes, timing, customDate, urgency } =
  CHANGE_DRAFT_BODY.properties!;

/**
 * Documentation of the edit request. The body is checked by the task form's rules, not by
 * class-validator, so every wrong field comes back at once.
 */
export const EDIT_PROJECT_BODY: SchemaObject = {
  type: 'object',
  description:
    'Send only the fields to change. An optional field sent as null or "" is cleared. If any field ' +
    'is wrong, nothing is saved and every wrong field is listed. The category, code, status and ' +
    'agreement cannot be changed.',
  properties: {
    title: {
      type: 'string',
      minLength: 4,
      maxLength: 80,
      nullable: true,
      description: 'Changes only when sent. Cleared means made from the description.',
    },
    description,
    answers,
    extraNotes,
    timing,
    customDate,
    timeZone: {
      type: 'string',
      example: 'America/New_York',
      description:
        "The browser's time zone. Used only when the timing or the custom date changes. Not sent: " +
        "the task's saved one. Unknown: India time.",
    },
    urgency,
    fileIds: {
      type: 'array',
      items: { type: 'string', format: 'uuid' },
      maxItems: 8,
      nullable: true,
      description:
        'Every file the task should have after the edit: ids already on it, and new ones from ' +
        'POST /projects/files. Files left out are removed and deleted.',
    },
  },
  additionalProperties: false,
};
