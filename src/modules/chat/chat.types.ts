import { ChatChannel, MessageSenderRole, ProjectStatus, Role, WorkCategory } from '@prisma/client';

/**
 * Who is looking at a message. Every serialised message is shaped for exactly one audience;
 * INTERNAL fields are dropped at this layer, never in the frontend (PRD §17 DEV note).
 */
export type ChatAudience = 'client' | 'doer' | 'staff';

export interface ChatProjectRef {
  id: string;
  projectCode: string;
  title: string;
  category: WorkCategory;
  status: ProjectStatus;
  clientId: string;
  supervisorUserId: string | null;
}

/**
 * Why a readable channel cannot be posted to (CH-007). Shown to the caller so the composer can
 * explain itself; never reveals anything about other participants.
 * - read_only: the project is Completed, Cancelled (or a draft)
 * - read_only_role: this role reads the channel but never posts in it
 * - not_coordinator_yet: the supervisor takes over the thread at payment; QQD coordinates until then
 * - coordinator_handed_over: payment confirmed, the supervisor is the coordinator now
 * - not_started: experts post once the work is under way
 * - no_open_ticket: Support joins the client thread only during an open escalation
 */
export type WriteBlockReason =
  | 'read_only'
  | 'read_only_role'
  | 'not_coordinator_yet'
  | 'coordinator_handed_over'
  | 'not_started'
  | 'no_open_ticket';

/** The caller's resolved participation in one project's chat. Produced by ChatAccessService. */
export interface ChatAccess {
  project: ChatProjectRef;
  userId: string;
  role: Role;
  audience: ChatAudience;
  /** Role the caller sends as; null when the caller may read but never send (Admin/Founder) */
  senderRole: MessageSenderRole | null;
  /** Expert discipline (doers only) */
  discipline: string | null;
  /** Doer display code, e.g. R-1042 (doers only) */
  doerCode: string | null;
  readable: ChatChannel[];
  writable: ChatChannel[];
  /** For each readable channel that is not writable, the reason (CH-007) */
  blocked: Partial<Record<ChatChannel, WriteBlockReason>>;
  canModerate: boolean;
  readOnly: boolean;
}

/** Channel names as used on the wire */
export type WireChannel = 'client' | 'internal';

export const toWireChannel = (c: ChatChannel): WireChannel =>
  c === ChatChannel.CLIENT ? 'client' : 'internal';

export const fromWireChannel = (c: WireChannel): ChatChannel =>
  c === 'client' ? ChatChannel.CLIENT : ChatChannel.INTERNAL;
