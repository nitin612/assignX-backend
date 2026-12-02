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
  canModerate: boolean;
  readOnly: boolean;
}

/** Channel names as used on the wire */
export type WireChannel = 'client' | 'internal';

export const toWireChannel = (c: ChatChannel): WireChannel =>
  c === ChatChannel.CLIENT ? 'client' : 'internal';

export const fromWireChannel = (c: WireChannel): ChatChannel =>
  c === 'client' ? ChatChannel.CLIENT : ChatChannel.INTERNAL;
