import { ChatChannel, HeldReason, MessageSenderRole, MessageState, Role } from '@prisma/client';
import {
  expertLabel,
  isMessageVisible,
  MessageWithRelations,
  serializeMessage,
} from './chat.serializer';
import { SYSTEM_MESSAGE_TEMPLATES } from './chat.constants';

const CLIENT_ID = '11111111-1111-1111-1111-111111111111';
const DOER_ID = '22222222-2222-2222-2222-222222222222';
const OTHER_DOER_ID = '33333333-3333-3333-3333-333333333333';
const SUPERVISOR_ID = '44444444-4444-4444-4444-444444444444';

function msg(overrides: Partial<MessageWithRelations> = {}): MessageWithRelations {
  return {
    id: 'msg-1',
    projectId: 'proj-1',
    channel: ChatChannel.CLIENT,
    senderRole: MessageSenderRole.EXPERT,
    senderId: DOER_ID,
    discipline: 'Design',
    body: 'Here is the first draft',
    state: MessageState.DELIVERED,
    heldReason: null,
    screeningNote: null,
    systemEvent: null,
    systemEventId: null,
    slaNotifiedAt: null,
    slaEscalatedAt: null,
    clientMessageId: null,
    screenedAt: new Date('2026-11-16T10:00:00Z'),
    moderatedById: null,
    moderatedAt: null,
    moderationNote: null,
    createdAt: new Date('2026-11-16T10:00:00Z'),
    updatedAt: new Date('2026-11-16T10:00:00Z'),
    sender: {
      id: DOER_ID,
      fullName: 'Ravi Kumar',
      role: Role.DOER,
      doerProfile: { doerCode: 'R-1042' },
    },
    moderatedBy: null,
    attachments: [],
    ...overrides,
  };
}

const opts = (audience: 'client' | 'doer' | 'staff', viewerId: string | null) => ({
  audience,
  viewerId,
  apiPrefix: 'api/v1',
});

describe('chat serializer', () => {
  describe('anonymity (BR-001, BR-002, FR-CH-013)', () => {
    it('shows an expert to the client by discipline only: no name, id or doer code', () => {
      const out = serializeMessage(msg(), opts('client', CLIENT_ID));
      expect(out.sender.label).toBe('Design Expert');
      expect(out.sender).not.toHaveProperty('userId');
      expect(out.sender).not.toHaveProperty('name');
      expect(out.sender).not.toHaveProperty('doerCode');
      expect(JSON.stringify(out)).not.toContain('Ravi');
      expect(JSON.stringify(out)).not.toContain(DOER_ID);
      expect(JSON.stringify(out)).not.toContain('R-1042');
    });

    it('shows other experts to a doer as discipline plus doer code only', () => {
      const out = serializeMessage(msg(), opts('doer', OTHER_DOER_ID));
      expect(out.sender.label).toBe('Design Expert');
      expect(out.sender.doerCode).toBe('R-1042');
      expect(out.sender).not.toHaveProperty('name');
      expect(JSON.stringify(out)).not.toContain(DOER_ID);
    });

    it('never reveals client identity to a doer', () => {
      const m = msg({
        senderRole: MessageSenderRole.CLIENT,
        senderId: CLIENT_ID,
        discipline: null,
        sender: { id: CLIENT_ID, fullName: 'Asha Mehta', role: Role.CLIENT, doerProfile: null },
      });
      const out = serializeMessage(m, opts('doer', DOER_ID));
      expect(out.sender.label).toBe('Client');
      expect(JSON.stringify(out)).not.toContain('Asha');
      expect(JSON.stringify(out)).not.toContain(CLIENT_ID);
    });

    it('labels QQD and supervisor messages "Coordinator" for the client', () => {
      const m = msg({
        senderRole: MessageSenderRole.COORDINATOR,
        senderId: SUPERVISOR_ID,
        discipline: null,
        sender: { id: SUPERVISOR_ID, fullName: 'Supervisor Sam', role: Role.SUPERVISOR, doerProfile: null },
      });
      const out = serializeMessage(m, opts('client', CLIENT_ID));
      expect(out.sender.label).toBe('Coordinator');
      expect(JSON.stringify(out)).not.toContain('Sam');
      expect(JSON.stringify(out)).not.toMatch(/supervisor|qqd/i);
    });

    it('gives staff the real identity and moderation metadata', () => {
      const out = serializeMessage(
        msg({ state: MessageState.HELD, heldReason: HeldReason.IDENTITY_REVEAL, screeningNote: 'Names city' }),
        opts('staff', SUPERVISOR_ID),
      );
      expect(out.sender.name).toBe('Ravi Kumar');
      expect(out.sender.userId).toBe(DOER_ID);
      expect(out.status).toBe('held');
      expect(out.moderation?.screeningNote).toBe('Names city');
    });
  });

  describe('held message visibility (FR-CH-007, BR-016, BR-017)', () => {
    const held = msg({
      state: MessageState.HELD,
      heldReason: HeldReason.CONTACT_DETAILS,
      screeningNote: 'Phone number',
    });

    it('is invisible to every recipient', () => {
      expect(isMessageVisible(held, 'client', CLIENT_ID)).toBe(false);
      expect(isMessageVisible(held, 'doer', OTHER_DOER_ID)).toBe(false);
      expect(isMessageVisible(held, 'client', null)).toBe(false);
    });

    it('is invisible to recipients while pending screening', () => {
      expect(isMessageVisible(msg({ state: MessageState.PENDING }), 'client', CLIENT_ID)).toBe(false);
    });

    it('shows the expert sender an explicit block reason', () => {
      expect(isMessageVisible(held, 'doer', DOER_ID)).toBe(true);
      const out = serializeMessage(held, opts('doer', DOER_ID));
      expect(out.status).toBe('blocked');
      expect(out.heldReason).toBe('contact_details');
      expect(out).not.toHaveProperty('moderation');
    });

    it('shows a client sender a neutral review state with no reason', () => {
      const clientHeld = msg({
        senderRole: MessageSenderRole.CLIENT,
        senderId: CLIENT_ID,
        state: MessageState.HELD,
        heldReason: HeldReason.CONTACT_DETAILS,
        screeningNote: 'Shared email',
        sender: { id: CLIENT_ID, fullName: 'Asha', role: Role.CLIENT, doerProfile: null },
      });
      const out = serializeMessage(clientHeld, opts('client', CLIENT_ID));
      expect(out.status).toBe('in_review');
      expect(out).not.toHaveProperty('heldReason');
      expect(out).not.toHaveProperty('moderation');
      expect(JSON.stringify(out)).not.toMatch(/contact|email/i);
    });

    it('hides a removed message from its sender but keeps it for staff (FR-CH-012)', () => {
      const removed = msg({ state: MessageState.REMOVED });
      expect(isMessageVisible(removed, 'doer', DOER_ID)).toBe(false);
      expect(isMessageVisible(removed, 'staff', SUPERVISOR_ID)).toBe(true);
    });

    it('shows approved messages to recipients with their original timestamp', () => {
      const approved = msg({ state: MessageState.APPROVED });
      expect(isMessageVisible(approved, 'client', CLIENT_ID)).toBe(true);
      expect(serializeMessage(approved, opts('client', CLIENT_ID)).createdAt).toBe(
        '2026-11-16T10:00:00.000Z',
      );
    });
  });

  it('echoes clientMessageId to the sender only', () => {
    const m = msg({ clientMessageId: 'abc-123' });
    expect(serializeMessage(m, opts('doer', DOER_ID)).clientMessageId).toBe('abc-123');
    expect(serializeMessage(m, opts('client', CLIENT_ID))).not.toHaveProperty('clientMessageId');
    expect(serializeMessage(m, opts('staff', null))).not.toHaveProperty('clientMessageId');
  });

  it('marks own messages and leaves their label empty', () => {
    const out = serializeMessage(msg(), opts('doer', DOER_ID));
    expect(out.sender.isOwn).toBe(true);
    expect(out.sender.label).toBeNull();
  });

  it('builds a private download path for attachments', () => {
    const out = serializeMessage(
      msg({ attachments: [{ id: 'att-1', fileName: 'draft.pdf', fileType: 'application/pdf', fileSize: 10 }] }),
      opts('client', CLIENT_ID),
    );
    expect(out.attachments[0].downloadPath).toBe('/api/v1/projects/proj-1/chat/attachments/att-1');
  });

  describe('expertLabel', () => {
    it.each([
      ['Design', 'Design Expert'],
      ['Writing Expert', 'Writing Expert'],
      ['', 'Expert'],
      [null, 'Expert'],
    ])('%p -> %p', (input, expected) => {
      expect(expertLabel(input)).toBe(expected);
    });
  });

  describe('system message templates (PRD §13.3)', () => {
    it('never names the doer and uses discipline only', () => {
      expect(SYSTEM_MESSAGE_TEMPLATES.expert_assigned({ discipline: 'Design' })).toBe(
        'A design expert has been allotted to your project',
      );
      expect(SYSTEM_MESSAGE_TEMPLATES.additional_expert_assigned({ discipline: '' })).toBe(
        'An expert has joined your project',
      );
    });
  });
});
