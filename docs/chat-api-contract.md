# Chat API and socket contract

The contract the three apps build against: AssignX (client), Dolancer (doer) and the supervisor portal (staff). PRD §13. Code: `src/modules/chat`.

All REST paths are under `/api/v1` and need `Authorization: Bearer <accessToken>`. A project can be given by id or by project code. Errors use the global shape `{ statusCode, message, ... }`. A 429 also carries `retryAfter` (seconds) and a `Retry-After` header.

## Vocabulary

| Term | Values |
|---|---|
| Channel (wire) | `client` (client, doers, staff), `internal` (doers and staff; never the client) |
| Audience | `client`, `doer`, `staff` (Supervisor, QQD, Support, Admin, Founder) |
| Sender role | `client`, `coordinator` (Supervisor or QQD), `expert`, `support`, `system` |
| Message status, per viewer | `sending` (own, not screened yet), `sent`, `in_review` (own client message held: neutral caption, no reason), `blocked` (own expert message held, with `heldReason`), `held` (staff only), `removed` (staff only) |
| Held reason | `contact_details`, `identity_reveal`, `screening_unavailable` |
| `blockedReason` (why the composer is off) | `read_only` (project completed or cancelled: "This conversation is closed. You can still read it."), `read_only_role` (Admin/Founder, or QQD/Support on internal), `not_coordinator_yet` (supervisor before payment), `coordinator_handed_over` (QQD after payment), `not_started` (doer before payment), `no_open_ticket` (Support without an open ticket) |

A held, pending or removed message is invisible to every recipient, with no placeholder. Its sender sees pending and held copies, but not removed ones. Staff see everything.

Labels: the client sees `Coordinator` and `<Discipline> Expert`. A doer sees `Client`, `Supervisor` and `<Discipline> Expert` plus `doerCode`. Staff also get `sender.userId` and `sender.name`. Own and system messages have `label: null`.

## Message object (`SerializedMessage`)

```ts
{
  id: string; projectId: string; channel: 'client' | 'internal';
  kind: 'message' | 'system';
  sender: { role; label: string | null; isOwn: boolean; doerCode?; userId?; name? };
  body: string;
  status: 'sending' | 'sent' | 'in_review' | 'blocked' | 'held' | 'removed';
  clientMessageId?: string;            // own messages only
  heldReason?: 'contact_details' | 'identity_reveal' | 'screening_unavailable';
  attachments: { id; fileName; fileType; fileSize; downloadPath }[];
  createdAt: string;                   // ISO; server time is authoritative
  moderation?: { heldReason; screeningNote; screenedAt; moderatedAt; moderatedBy; note }; // staff
}
```

Sort by `createdAt`, then `id`. An approved message keeps its original `createdAt`, so it slots into its original place.

## REST

| Method and path | Who | Body or query | Response |
|---|---|---|---|
| `GET /projects/:id/chat` | participants | | Chat meta (below) |
| `GET /projects/:id/messages` | readers of `client` | `before?` (message id), `limit?` 1..100 (default 50) | `{ channel, messages (oldest first), hasMore, nextCursor, readOnly, canSend }` |
| `POST /projects/:id/messages` | writers of `client` | `{ body (≤4000, may be empty with attachments), clientMessageId? ([A-Za-z0-9_-]{1,64}), attachmentIds? (≤10) }` | 201 `SerializedMessage` |
| `GET /projects/:id/internal-messages` | doers, staff | as above | as above |
| `POST /projects/:id/internal-messages` | doers, supervisor | as above | as above |
| `POST /projects/:id/chat/attachments` | writers | multipart `file` (≤50 MB, allow-listed types) | `{ id, fileName, fileType, fileSize }` |
| `GET /projects/:id/chat/attachments/:attachmentId` | readers who can see the message | | the file (download) |
| `GET /chat/inbox` | client, doer, supervisor, QQD | | `{ items: InboxItem[], totalUnread }` |
| `POST /projects/:id/chat/read` | readers | `{ channel, lastReadMessageId }` | 204 |
| `GET /portal/messages/held` | Supervisor (own projects), QQD, Support, Admin | `projectId?`, `limit?` | `{ total, items: [{ project, waitingMinutes, message }] }` oldest first |
| `GET /portal/messages/held/stats` | same | | `{ count, oldestAgeSeconds \| null, overdueCount, byReason: { contact_details, identity_reveal, screening_unavailable } }` |
| `POST /portal/messages/:id/moderate` | same | `{ action: 'approve' \| 'remove', note? (≤500) }` | 200 `SerializedMessage` (staff view) |
| `POST /portal/messages/moderate` | same | `{ ids (1..50 uuids), action, note? }` | `{ results: [{ id, ok, error?: { status, message } }] }`, one per id, in order |

Send errors: 400 empty or invalid; 403 not permitted (see `blockedReason`); 404 project not found or channel not readable (the two are indistinguishable); 409 `clientMessageId` already used in another conversation; 422 conversation closed; 429 rate limit (20 messages a minute).

Moderation errors: 404 message not found or not yours to moderate; 409 not awaiting moderation (already handled).

### Chat meta

```ts
{
  projectId, projectCode, title, status, readOnly, canModerate,
  you: { role: 'client' | 'coordinator' | 'expert' | 'support' | null, label?, doerCode? },
  channels: {
    client:   { canRead, canSend, blockedReason: BlockedReason | null },
    internal: { canRead, canSend, blockedReason: BlockedReason | null },
  },
  participants: [{ role, label, isYou, doerCode?, userId?, name? }],
}
```

### Inbox item

```ts
{
  projectId, projectCode,
  title: string | null,          // null for doers (client-written text)
  category, status,              // status lowercase
  channel: 'client' | 'internal',
  last: { id, kind, senderLabel, isOwn, preview /* ≤120 chars */, createdAt } | null,
  unreadCount: number,           // visible to you, not yours, after your read marker
  updatedAt: string,
  workId?: string,               // doers only: their own assignment id (the doer app's /work/:id)
}
```

Rows: client = own non-draft projects, `client` only. Doer = accepted or completed assignments, both channels. Supervisor = assigned projects, both. QQD = pre-payment projects, `client`. Support and Admin get none (they use the queue). Newest first, at most 100 projects.

The read marker only moves forward and is private: nobody else learns that you read anything (no read receipts).

## Socket.IO

Connect: `io(`${origin}/chat`, { auth: { token: accessToken } })`. Long-polling fallback is built in.

On connect the server joins you to `u:<userId>` and, for QQD, Support, Admin and Founder, to `moderation`. A bad token gets `chat:error { status: 401, message }`, then a disconnect. Events sent right after connecting wait for authentication, so there is no need to wait. When the access token expires, the next event gets a 401 ack, `chat:error { status: 401, message: 'Session expired' }`, then a disconnect: refresh the token and reconnect.

### Client to server (all acknowledged)

Ack shape: `{ ok: true, data }` or `{ ok: false, error: { status, message, retryAfter? } }`.

| Event | Payload | `data` |
|---|---|---|
| `chat:join` | `{ projectId }` | chat meta. Joins `p:<projectId>:<channel>:<audience>` for every readable channel |
| `chat:leave` | `{ projectId }` | `{ projectId, userId }` |
| `chat:send` | `{ projectId, channel, body, clientMessageId?, attachmentIds? }` | `SerializedMessage` (same rules and errors as REST) |

### Server to client

| Event | Room | Payload | What to do |
|---|---|---|---|
| `message:new` | project rooms (sender excluded); staff room also gets held messages | `SerializedMessage` for that audience | upsert by `id` |
| `message:updated` | sender's `u:` room (all their devices); staff room | `SerializedMessage` | upsert by `id`; match optimistic bubbles by `clientMessageId` |
| `message:removed` | sender's `u:` room | `{ id, projectId, channel }` | drop it |
| `moderation:held` | `moderation`, the project supervisor's `u:` room | staff `SerializedMessage` | add to the queue |
| `moderation:resolved` | same | `{ id, projectId, state: 'approved' \| 'removed' }` | remove from the queue |
| `moderation:overdue` | the alerted user's `u:` room | `{ level: 'supervisor' \| 'qqd', count, messageIds }` | badge or toast; also an `approvals` notification linking `/moderation` |
| `project:updated` | every project room | `{ projectId, projectCode, status (lowercase), readOnly }` | refetch chat meta (composer state) and the project |
| `chat:access-revoked` | a removed doer's `u:` room | `{ projectId }` | leave the thread; the server already removed the sockets from its rooms |
| `chat:read` | the reader's `u:` room | `{ projectId, channel, unreadCount }` | update the dot on the reader's other devices |
| `notification:new` | the recipient's `u:` room | `{ id, category: 'messages', projectId }` | reload notifications |
| `chat:error` | the socket | `{ status, message }` | 401: refresh the token and reconnect |

## Notifications (in-app)

A visible message creates or updates one unread `messages` notification per recipient and project within 10 minutes: "1 new message", then "N new messages". The sender is never notified, and a held message notifies nobody until it is approved.

- Client channel: the client, accepted doers, the assigned supervisor.
- Internal channel: doers and the supervisor.
- System lines: the client only.
- Links: client and supervisor `/projects/<projectId>`, doer `/work/<projectDoerId>`.

Email after 30 minutes unread is not sent yet (needs the email provider).

## System lines

`ChatLifecycleService.onProjectEvent(projectId, event, { discipline?, eventId? })` posts one line in the client channel and emits `project:updated`. The same `eventId` never posts twice. Wired today: `task_submitted`, on submit. The others (`quote_sent`, `quote_updated`, `payment_confirmed`, `expert_assigned`, `additional_expert_assigned`, `revision_requested`, `delivered`, `approved`, `flag_raised`, `cancelled`) are called by those modules when they exist.

## Reconnect and catch-up

1. On reconnect, rooms are gone: emit `chat:join` again for every open thread. Retry on a failed ack with back-off.
2. Refetch the newest page of each open thread and merge by `id`. Events missed while offline are not replayed.
3. Refetch `GET /chat/inbox` for unread counts.

## Idempotent resend

Give each outgoing message a `clientMessageId` once, when it is created, and keep it across retries. Resending the same `clientMessageId` to the same conversation returns the original message instead of a duplicate. Reusing it in a different conversation is a 409.

## Hold SLA

Held 15 minutes: the project's supervisor (QQD when there is none) gets `moderation:overdue` and an `approvals` notification. Held 30 minutes: every active QQD member. Each fires once per message. The job runs every minute when `CHAT_SLA_JOB_ENABLED=true`; run it on one instance only.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `CHAT_SCREENING_ENABLED` | `false` | Off for now in every environment: messages go straight to the recipients and nothing is held. A separate content moderation service will take this over. When `true`, needs `ANTHROPIC_API_KEY` |
| `ANTHROPIC_API_KEY` | | |
| `CHAT_SCREENING_MODEL` | `claude-haiku-5-5` | |
| `CHAT_SCREENING_TIMEOUT_MS` | `2000` | 1..60000. A timeout holds the message (fail closed) |
| `CHAT_STORAGE_DIR` | `storage` | private attachment storage |
| `CHAT_SLA_JOB_ENABLED` | `false` | |

## Testing

- `npm run seed:chat` creates `chat.<role>@assignx.test` users and three projects (`CHAT-ACTIVE`, `CHAT-PREPAY`, `CHAT-DONE`). It writes the generated passwords to `prisma/seed-chat.out.json`, which is git-ignored.
- `npm run test:e2e` runs the chat suites against `assignx_chat_test`.
- `npm run test:screening-eval` calls the real model and is skipped without a key.
