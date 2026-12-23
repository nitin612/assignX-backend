import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { TASK_CATEGORIES } from '../task-form.catalog';

/**
 * Swagger shapes for the draft API (AD-5). Bodies are checked by the task form rules
 * (task-form.validator.ts), not by class-validator, so these schemas are documentation only.
 */
const CATEGORY_SLUGS = TASK_CATEGORIES.map((c) => c.slug);
const TIMINGS = ['none', '24h', '2_3_days', '1_week', 'custom'];
const URGENCIES = ['standard', 'express', 'urgent'];

export const START_DRAFT_BODY: SchemaObject = {
  type: 'object',
  description: 'Send a description, a category, or both. No other field is accepted here.',
  properties: {
    description: {
      type: 'string',
      minLength: 1,
      maxLength: 3000,
      example: 'Edit my wedding video',
    },
    category: { type: 'string', enum: CATEGORY_SLUGS, example: 'creative' },
  },
  additionalProperties: false,
};

export const CHANGE_DRAFT_BODY: SchemaObject = {
  type: 'object',
  description:
    'Send only the fields that changed. A field sent as null or "" is cleared. If any field is wrong, ' +
    'nothing is saved and every wrong field is listed. Contact details (name, email, phone) are refused. ' +
    'Changing the category clears the answers.',
  properties: {
    step: { type: 'integer', minimum: 1, maximum: 6, example: 3 },
    category: { type: 'string', enum: CATEGORY_SLUGS, nullable: true },
    description: { type: 'string', maxLength: 3000, nullable: true },
    answers: {
      type: 'object',
      description:
        "Answers to the category's questions, by question key. Merged question by question; an empty " +
        'value ("", null or []) removes that answer. Required answers may be missing until submit.',
      additionalProperties: true,
      example: { mediaKind: 'Video editing' },
    },
    extraNotes: { type: 'string', maxLength: 1000, nullable: true },
    timing: { type: 'string', enum: TIMINGS, nullable: true, description: 'Cleared means "none".' },
    customDate: {
      type: 'string',
      format: 'date',
      nullable: true,
      description: 'YYYY-MM-DD, only with timing "custom".',
      example: '2027-01-15',
    },
    urgency: {
      type: 'string',
      enum: URGENCIES,
      nullable: true,
      description: 'Cleared means "standard".',
    },
    agreement: {
      type: 'object',
      nullable: true,
      properties: {
        accepted: { type: 'boolean', example: true },
        termsVersion: { type: 'string', maxLength: 50, example: 'tos-2026-12' },
        refundPolicyVersion: { type: 'string', maxLength: 50, example: 'refund-2026-12' },
      },
    },
  },
  additionalProperties: false,
};

export const DRAFT_SCHEMA: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    step: {
      type: 'integer',
      description:
        'Step to show: a visitor at 6 comes back at 5; a signed-in client never sees 5 or 6.',
    },
    category: { type: 'string', enum: CATEGORY_SLUGS, nullable: true },
    description: { type: 'string', nullable: true },
    answers: { type: 'object', additionalProperties: true },
    extraNotes: { type: 'string', nullable: true },
    timing: { type: 'string', enum: TIMINGS },
    customDate: { type: 'string', format: 'date', nullable: true },
    urgency: { type: 'string', enum: URGENCIES },
    agreement: {
      type: 'object',
      properties: {
        accepted: { type: 'boolean' },
        acceptedAt: { type: 'string', format: 'date-time', nullable: true },
        termsVersion: { type: 'string', nullable: true },
        refundPolicyVersion: { type: 'string', nullable: true },
      },
    },
    files: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          type: { type: 'string' },
          sizeBytes: { type: 'integer' },
          addedAt: { type: 'string', format: 'date-time' },
        },
      },
    },
    lastChangedAt: { type: 'string', format: 'date-time' },
  },
};

export const FIELD_ERRORS_SCHEMA: SchemaObject = {
  type: 'object',
  properties: {
    statusCode: { type: 'integer', example: 400 },
    message: { type: 'string', example: 'Some fields are not valid' },
    errors: {
      type: 'array',
      items: {
        type: 'object',
        properties: { field: { type: 'string' }, reason: { type: 'string' } },
      },
      example: [{ field: 'urgency', reason: 'must be one of: standard, express, urgent' }],
    },
  },
};
