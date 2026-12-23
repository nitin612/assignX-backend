import { TaskDraft, TaskDraftFile } from '@prisma/client';
import {
  categoryRuleByCategory,
  formValueForTiming,
  formValueForUrgency,
} from '../task-form.catalog';

/**
 * The draft as the client app sees it (AD-5 contract). Values use the form's own names
 * (category "writing", timing "24h", urgency "express"), so the frontend needs no
 * translation (spec 5.6). There is never a price or surcharge in it (spec 4.4).
 */
export interface DraftFileResponse {
  id: string;
  name: string;
  type: string;
  sizeBytes: number;
  addedAt: string;
}

export interface DraftResponse {
  id: string;
  step: number;
  category: string | null;
  description: string | null;
  answers: Record<string, unknown>;
  extraNotes: string | null;
  timing: string;
  customDate: string | null;
  urgency: string;
  agreement: {
    accepted: boolean;
    acceptedAt: string | null;
    termsVersion: string | null;
    refundPolicyVersion: string | null;
  };
  files: DraftFileResponse[];
  lastChangedAt: string;
}

/**
 * Spec 3.6: contact details are never saved on the draft (7.3), so a visitor who stopped
 * at step 6 comes back at step 5, and a signed-in client never sees steps 5 and 6.
 */
export function stepToShow(savedStep: number, signedIn: boolean): number {
  if (signedIn) return Math.min(savedStep, 4);
  return Math.min(savedStep, 5);
}

export function toDraftResponse(
  draft: TaskDraft,
  files: TaskDraftFile[],
  signedIn: boolean,
): DraftResponse {
  const answers =
    typeof draft.answers === 'object' && draft.answers !== null && !Array.isArray(draft.answers)
      ? (draft.answers as Record<string, unknown>)
      : {};
  return {
    id: draft.id,
    step: stepToShow(draft.step, signedIn),
    category: draft.category ? (categoryRuleByCategory(draft.category)?.slug ?? null) : null,
    description: draft.description,
    answers,
    extraNotes: draft.extraNotes,
    timing: formValueForTiming(draft.timing),
    customDate: draft.customDate ? draft.customDate.toISOString().slice(0, 10) : null,
    urgency: formValueForUrgency(draft.urgency),
    agreement: {
      accepted: draft.termsAcceptedAt !== null,
      acceptedAt: draft.termsAcceptedAt?.toISOString() ?? null,
      termsVersion: draft.termsVersion,
      refundPolicyVersion: draft.refundPolicyVersion,
    },
    files: files.map((f) => ({
      id: f.id,
      name: f.fileName,
      type: f.fileType,
      sizeBytes: f.sizeBytes,
      addedAt: f.createdAt.toISOString(),
    })),
    lastChangedAt: draft.lastChangedAt.toISOString(),
  };
}
