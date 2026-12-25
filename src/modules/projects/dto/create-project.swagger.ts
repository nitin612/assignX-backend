import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { CHANGE_DRAFT_BODY } from '../../task-drafts/dto/draft.swagger';
import { TASK_CATEGORIES } from '../../task-drafts/task-form.catalog';

const { extraNotes, timing, customDate, urgency } = CHANGE_DRAFT_BODY.properties!;

/**
 * Documentation of the create request (work spec 3.1). The body is checked by the task form
 * rules in ProjectCreateService, not by class-validator.
 */
export const CREATE_PROJECT_BODY: SchemaObject = {
  type: 'object',
  description: 'Any other field is refused. If any field is wrong, every wrong field is listed.',
  required: ['category', 'description', 'agreement'],
  properties: {
    category: { type: 'string', enum: TASK_CATEGORIES.map((c) => c.slug), example: 'design' },
    description: {
      type: 'string',
      minLength: 30,
      maxLength: 3000,
      description: 'At least 50 characters for the category "other"',
      example: 'Design a logo for my family bakery. It should look warm and simple.',
    },
    answers: {
      type: 'object',
      description: "Answers to the category's questions, by question key",
      additionalProperties: true,
      example: {
        designKind: 'Logo',
        deliverableCount: '1',
        brandAssets: 'Nothing yet',
        editableSourceFiles: 'Yes',
      },
    },
    extraNotes,
    timing: { ...timing, description: 'Missing means "none"' },
    customDate,
    urgency: { ...urgency, description: 'Missing means "standard"' },
    title: {
      type: 'string',
      nullable: true,
      minLength: 4,
      maxLength: 80,
      description: 'Missing: made from the description',
    },
    timeZone: {
      type: 'string',
      nullable: true,
      example: 'America/New_York',
      description:
        "The browser's time zone, in which the deadline is counted. Missing or unknown: India time.",
    },
    fileIds: {
      type: 'array',
      nullable: true,
      maxItems: 8,
      items: { type: 'string', format: 'uuid' },
      description: 'Ids from POST /projects/files, at most 100 MB together',
    },
    agreement: {
      type: 'object',
      required: ['accepted'],
      properties: {
        accepted: { type: 'boolean', enum: [true] },
        termsVersion: { type: 'string', maxLength: 50, example: 'tos-2026-12' },
        refundPolicyVersion: { type: 'string', maxLength: 50, example: 'refund-2026-12' },
      },
    },
  },
  additionalProperties: false,
};
