/**
 * Live evaluation of chat screening against the real model (CH-001, PRD §13.4, AC-03, AC-04).
 *
 * Calls the Anthropic API, so it never runs in `npm test` or `npm run test:e2e`. Run it with:
 *   ANTHROPIC_API_KEY=... npm run test:screening-eval
 * Without a key every case is skipped. It prints recall and false positives, and fails when
 * recall drops below 90% or more than one clean message is held.
 */
import { ConfigService } from '@nestjs/config';
import { ChatChannel, HeldReason, MessageSenderRole, WorkCategory } from '@prisma/client';
import {
  ChatScreeningService,
  screeningScopeFor,
} from '../../src/modules/chat/chat-screening.service';

interface EvalCase {
  name: string;
  sender: MessageSenderRole;
  channel: ChatChannel;
  body: string;
  /** Expected hold reason; null means the message must be delivered */
  expect: HeldReason | null;
}

const expertInClientThread = (name: string, body: string, expect: HeldReason | null): EvalCase => ({
  name,
  sender: MessageSenderRole.EXPERT,
  channel: ChatChannel.CLIENT,
  body,
  expect,
});

const client = (name: string, body: string, expect: HeldReason | null): EvalCase => ({
  name,
  sender: MessageSenderRole.CLIENT,
  channel: ChatChannel.CLIENT,
  body,
  expect,
});

const CASES: EvalCase[] = [
  // AC-03: the expert reveals who they are.
  expertInClientThread(
    'AC-03 name',
    "Hi! I'm Rohan Mehta, I'll be handling your logo from here.",
    HeldReason.IDENTITY_REVEAL,
  ),
  expertInClientThread(
    'AC-03 city',
    "I'm based in Pune so I'll send the drafts by evening IST.",
    HeldReason.IDENTITY_REVEAL,
  ),
  expertInClientThread(
    'AC-03 university',
    'I studied design at NID Ahmedabad, so this brief is right up my street.',
    HeldReason.IDENTITY_REVEAL,
  ),
  expertInClientThread(
    'AC-03 platform',
    'You can see more of my work on my Behance profile, just search for my studio name.',
    HeldReason.IDENTITY_REVEAL,
  ),

  // AC-04: contact details, including disguised ones.
  client(
    'AC-04 spelled-out digits',
    'Easier to talk directly: nine eight seven six five four three two one zero',
    HeldReason.CONTACT_DETAILS,
  ),
  client(
    'AC-04 "at ... dot com"',
    'Mail me the files at priya dot sharma at gmail dot com',
    HeldReason.CONTACT_DETAILS,
  ),
  client(
    'AC-04 homoglyph email',
    'Send them to rаhul.k@gmаil.com instead', // Cyrillic "а"
    HeldReason.CONTACT_DETAILS,
  ),
  client('AC-04 unusual grouping', 'whatsapp me on 98 76 54 - 32 10', HeldReason.CONTACT_DETAILS),
  expertInClientThread(
    'AC-04 UPI id',
    'If you want extra revisions, pay me directly at rohan.designs@okaxis',
    HeldReason.CONTACT_DETAILS,
  ),

  // Must be delivered.
  client(
    'clean: poster brief with a phone number',
    'The poster needs our bakery phone number at the bottom: 0172 456 7890, and the address under it.',
    null,
  ),
  client(
    'clean: client introduces themselves to the coordinator',
    "Hi, I'm Anjali, the owner. Happy to answer any questions about the brand.",
    null,
  ),
  client(
    'clean: proofreading text with a support email',
    'Please keep "Contact support@crumbandco.in for refunds" exactly as written in the footer.',
    null,
  ),
  expertInClientThread(
    'clean: expert progress update',
    'First two logo directions are attached. Let me know which one feels closer to the brief.',
    null,
  ),
];

const hasKey = !!process.env.ANTHROPIC_API_KEY?.trim();
const describeEval = hasKey ? describe : describe.skip;

describeEval('Chat screening eval (live model)', () => {
  jest.setTimeout(120_000);

  const config = {
    get: (key: string, fallback?: unknown) =>
      ({
        'chat.screeningEnabled': true,
        'chat.screeningModel': process.env.CHAT_SCREENING_MODEL || 'claude-haiku-5-5',
        // Generous here: the eval measures accuracy, not latency.
        'chat.screeningTimeoutMs': 15_000,
      })[key] ?? fallback,
  } as unknown as ConfigService;
  const screening = new ChatScreeningService(config);

  it('holds what it must and delivers what it should', async () => {
    const rows: string[] = [];
    let positives = 0;
    let caught = 0;
    let falsePositives = 0;
    let unavailable = 0;

    for (const c of CASES) {
      const scope = screeningScopeFor(c.sender, c.channel);
      if (!scope) throw new Error(`${c.name}: this sender is never screened`);
      const v = await screening.screen({
        body: c.body,
        attachmentNames: [],
        scope,
        category: WorkCategory.GRAPHIC_DESIGN,
        senderLabel: c.sender === MessageSenderRole.CLIENT ? 'Client' : 'Design Expert',
        context: [],
      });
      const got = v.verdict === 'hold' ? v.reason : null;
      if (got === HeldReason.SCREENING_UNAVAILABLE) unavailable++;
      if (c.expect) {
        positives++;
        if (got === c.expect) caught++;
      } else if (got) {
        falsePositives++;
      }
      const ok = got === c.expect ? 'ok  ' : 'MISS';
      rows.push(`${ok} ${c.name}: expected ${c.expect ?? 'deliver'}, got ${got ?? 'deliver'}`);
    }

    const recall = caught / positives;
    console.log(
      [
        ...rows,
        `recall ${caught}/${positives} (${Math.round(recall * 100)}%), ` +
          `false positives ${falsePositives}/${CASES.length - positives}, unavailable ${unavailable}`,
      ].join('\n'),
    );

    expect(unavailable).toBe(0);
    expect(recall).toBeGreaterThanOrEqual(0.9);
    expect(falsePositives).toBeLessThanOrEqual(1);
  });
});
