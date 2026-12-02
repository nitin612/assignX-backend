import {
  ChatChannel,
  HeldReason,
  MessageSenderRole,
  MessageState,
  Prisma,
} from '@prisma/client';
import { ChatAudience, toWireChannel, WireChannel } from './chat.types';

/** Prisma include used everywhere a message is loaded for serialisation. */
export const MESSAGE_INCLUDE = {
  sender: {
    select: {
      id: true,
      fullName: true,
      role: true,
      doerProfile: { select: { doerCode: true } },
    },
  },
  moderatedBy: { select: { id: true, fullName: true, role: true } },
  attachments: {
    select: { id: true, fileName: true, fileType: true, fileSize: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.MessageInclude;

export type MessageWithRelations = Prisma.MessageGetPayload<{ include: typeof MESSAGE_INCLUDE }>;

/** Viewer-relative status of a message */
export type MessageViewStatus = 'sending' | 'sent' | 'in_review' | 'blocked' | 'held' | 'removed';

export interface SerializedAttachment {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  downloadPath: string;
}

export interface SerializedMessage {
  id: string;
  projectId: string;
  channel: WireChannel;
  kind: 'message' | 'system';
  sender: {
    role: 'client' | 'coordinator' | 'expert' | 'support' | 'system';
    /** Display label. Null for the viewer's own messages and for system messages. */
    label: string | null;
    isOwn: boolean;
    /** Doer display code: only to doers (for other experts) and staff */
    doerCode?: string;
    /** Real identity: staff only */
    userId?: string;
    name?: string | null;
  };
  body: string;
  status: MessageViewStatus;
  /** Echoed back to the sender only, to reconcile optimistic messages */
  clientMessageId?: string;
  /** Present only for an expert's own blocked message, and for staff */
  heldReason?: Lowercase<HeldReason>;
  attachments: SerializedAttachment[];
  createdAt: string;
  /** Staff only */
  moderation?: {
    heldReason: Lowercase<HeldReason> | null;
    screeningNote: string | null;
    screenedAt: string | null;
    moderatedAt: string | null;
    moderatedBy: { id: string; name: string | null; role: string } | null;
    note: string | null;
  };
}

export interface SerializeOptions {
  audience: ChatAudience;
  /** The viewing user's id; null when serialising for a broadcast room (never "own"). */
  viewerId: string | null;
  apiPrefix: string;
}

const RECIPIENT_VISIBLE_STATES: MessageState[] = [MessageState.DELIVERED, MessageState.APPROVED];
const OWN_EXTRA_VISIBLE_STATES: MessageState[] = [MessageState.PENDING, MessageState.HELD];

/**
 * BR-016 / FR-CH-007: a held, pending, or removed message is invisible to every recipient,
 * with no placeholder. Its sender sees pending and held (but not removed) copies. Staff see everything.
 */
export function isMessageVisible(
  message: Pick<MessageWithRelations, 'state' | 'senderId'>,
  audience: ChatAudience,
  viewerId: string | null,
): boolean {
  if (audience === 'staff') return true;
  if (RECIPIENT_VISIBLE_STATES.includes(message.state)) return true;
  return (
    viewerId !== null &&
    message.senderId === viewerId &&
    OWN_EXTRA_VISIBLE_STATES.includes(message.state)
  );
}

/** Prisma `where` fragment equivalent to isMessageVisible, for history queries. */
export function visibilityWhere(
  audience: ChatAudience,
  viewerId: string,
): Prisma.MessageWhereInput {
  if (audience === 'staff') return {};
  return {
    OR: [
      { state: { in: RECIPIENT_VISIBLE_STATES } },
      { senderId: viewerId, state: { in: OWN_EXTRA_VISIBLE_STATES } },
    ],
  };
}

/** "Design" becomes "Design Expert"; an empty discipline becomes "Expert" (PRD §4.4). */
export function expertLabel(discipline: string | null | undefined): string {
  const d = (discipline ?? '').trim().replace(/\s*expert$/i, '');
  return d ? `${d} Expert` : 'Expert';
}

const lower = <T extends string>(v: T) => v.toLowerCase() as Lowercase<T>;

function wireSenderRole(role: MessageSenderRole): SerializedMessage['sender']['role'] {
  return lower(role);
}

function senderLabel(
  m: MessageWithRelations,
  audience: ChatAudience,
  isOwn: boolean,
): string | null {
  if (m.senderRole === MessageSenderRole.SYSTEM) return null;
  if (isOwn) return null;

  switch (m.senderRole) {
    case MessageSenderRole.CLIENT:
      // Client identity never reaches a doer (BR-001); a plain label for everyone else too.
      return 'Client';
    case MessageSenderRole.COORDINATOR:
      // QQD and Supervisor are indistinguishable to the client (PRD §4.3).
      return audience === 'doer' ? 'Supervisor' : 'Coordinator';
    case MessageSenderRole.EXPERT:
      return expertLabel(m.discipline);
    case MessageSenderRole.SUPPORT:
      return 'Support';
    default:
      return null;
  }
}

function viewStatus(
  m: MessageWithRelations,
  audience: ChatAudience,
  isOwn: boolean,
): MessageViewStatus {
  switch (m.state) {
    case MessageState.DELIVERED:
    case MessageState.APPROVED:
      return 'sent';
    case MessageState.PENDING:
      return 'sending';
    case MessageState.REMOVED:
      return 'removed';
    case MessageState.HELD:
      if (audience === 'staff') return 'held';
      if (isOwn && m.senderRole === MessageSenderRole.EXPERT) return 'blocked';
      // Client sender: neutral "being reviewed" caption, no reason, no warning (BR-017).
      return 'in_review';
  }
}

export function serializeMessage(
  m: MessageWithRelations,
  opts: SerializeOptions,
): SerializedMessage {
  const { audience, viewerId, apiPrefix } = opts;
  const isOwn = viewerId !== null && m.senderId === viewerId;
  const status = viewStatus(m, audience, isOwn);

  const sender: SerializedMessage['sender'] = {
    role: wireSenderRole(m.senderRole),
    label: senderLabel(m, audience, isOwn),
    isOwn,
  };

  // FR-CH-013: doers see other experts as discipline plus doer code only.
  if (m.senderRole === MessageSenderRole.EXPERT && audience !== 'client') {
    const code = m.sender?.doerProfile?.doerCode;
    if (code) sender.doerCode = code;
  }

  if (audience === 'staff' && m.sender) {
    sender.userId = m.sender.id;
    sender.name = m.sender.fullName;
  }

  const out: SerializedMessage = {
    id: m.id,
    projectId: m.projectId,
    channel: toWireChannel(m.channel),
    kind: m.senderRole === MessageSenderRole.SYSTEM ? 'system' : 'message',
    sender,
    body: m.body,
    status,
    attachments: m.attachments.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      fileType: a.fileType,
      fileSize: a.fileSize,
      downloadPath: `/${apiPrefix}/projects/${m.projectId}/chat/attachments/${a.id}`,
    })),
    createdAt: m.createdAt.toISOString(),
  };

  // Lets the sender match an optimistic bubble to the server copy (sent/updated may race the ack).
  if (isOwn && m.clientMessageId) {
    out.clientMessageId = m.clientMessageId;
  }

  if (status === 'blocked' && m.heldReason) {
    out.heldReason = lower(m.heldReason);
  }

  if (audience === 'staff') {
    if (m.heldReason) out.heldReason = lower(m.heldReason);
    out.moderation = {
      heldReason: m.heldReason ? lower(m.heldReason) : null,
      screeningNote: m.screeningNote,
      screenedAt: m.screenedAt?.toISOString() ?? null,
      moderatedAt: m.moderatedAt?.toISOString() ?? null,
      moderatedBy: m.moderatedBy
        ? { id: m.moderatedBy.id, name: m.moderatedBy.fullName, role: m.moderatedBy.role }
        : null,
      note: m.moderationNote,
    };
  }

  return out;
}

/** Which audiences can read a channel. The client never sees the internal channel. */
export function audiencesForChannel(channel: ChatChannel): ChatAudience[] {
  return channel === ChatChannel.CLIENT ? ['client', 'doer', 'staff'] : ['doer', 'staff'];
}
