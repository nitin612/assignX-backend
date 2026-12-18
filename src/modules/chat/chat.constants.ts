import { WorkCategory } from '@prisma/client';

/** PRD §13.6 composer limits */
export const MESSAGE_MAX_LENGTH = 4000;
export const HISTORY_PAGE_SIZE = 50;
export const HISTORY_MAX_PAGE_SIZE = 100;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

/** PRD §13.6: 20 messages per minute per user */
export const RATE_LIMIT_MAX_MESSAGES = 20;
export const RATE_LIMIT_WINDOW_MS = 60_000;

/** PRD §13.4: the model receives the last five messages for context */
export const SCREENING_CONTEXT_MESSAGES = 5;

/** Same size ceiling as submission attachments (WorkModule multer limit) */
export const CHAT_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;

/**
 * MIME allowlist for chat attachments. SVG and HTML are deliberately excluded because
 * they can carry script when opened in a browser.
 */
export const CHAT_ATTACHMENT_MIME_ALLOWLIST = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'audio/mpeg',
  'audio/wav',
  'video/mp4',
  'video/quicktime',
]);

/**
 * Default expert discipline per category (PRD §4.4). Used when a ProjectDoer row has no
 * explicit discipline. An empty string renders as plain "Expert".
 */
export const CATEGORY_DISCIPLINE: Record<WorkCategory, string> = {
  WEBSITE_DEVELOPMENT: 'Development',
  MOBILE_APP_DEVELOPMENT: 'Development',
  UI_UX_DESIGN: 'Design',
  GRAPHIC_DESIGN: 'Design',
  VIDEO_EDITING: 'Media',
  AI_AUTOMATION: 'Automation',
  DIGITAL_MARKETING: 'Marketing',
  CONTENT_WRITING: 'Writing',
  OTHER: '',
};

/** System message templates (PRD §13.3). Never name a doer, payout, or sourcing mechanics. */
export type SystemEvent =
  | 'task_submitted'
  | 'quote_sent'
  | 'quote_updated'
  | 'payment_confirmed'
  | 'expert_assigned'
  | 'additional_expert_assigned'
  | 'revision_requested'
  | 'delivered'
  | 'approved'
  | 'flag_raised'
  | 'cancelled';

function expertPhrase(discipline?: string): string {
  const d = (discipline ?? '').trim().replace(/\s*expert$/i, '').toLowerCase();
  return d ? `A ${d} expert` : 'An expert';
}

export const SYSTEM_MESSAGE_TEMPLATES: Record<SystemEvent, (p: { discipline?: string }) => string> = {
  task_submitted: () => 'Task submitted',
  quote_sent: () => 'A quote has been sent',
  quote_updated: () => 'Your quote has been updated',
  payment_confirmed: () => 'Payment confirmed',
  expert_assigned: (p) => `${expertPhrase(p.discipline)} has been allotted to your project`,
  additional_expert_assigned: (p) => `${expertPhrase(p.discipline)} has joined your project`,
  revision_requested: () => 'Revision requested',
  delivered: () => 'Your work has been delivered',
  approved: () => 'You approved this delivery. Project complete.',
  flag_raised: () => 'This project has been escalated',
  cancelled: () => 'This task was cancelled',
};

/** Hold SLA (PRD §13.4): alert the supervisor after 15 minutes, escalate to QQD after 30. */
export const HOLD_SLA_SUPERVISOR_MS = 15 * 60_000;
export const HOLD_SLA_ESCALATE_MS = 30 * 60_000;
/** Most held messages one bulk moderation request may act on (CH-003) */
export const BULK_MODERATE_MAX = 50;
