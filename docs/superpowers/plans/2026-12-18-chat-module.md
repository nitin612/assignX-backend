# Chat Module (Backend + AssignX + Dolancer + Supervisor Portal) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the chat module end to end: the backend APIs and socket events first, then complete, PRD-compliant chat in all three frontends (AssignX client, Dolancer doer, Supervisor portal).

**Architecture:** One NestJS chat module (`D:\assignX\src\modules\chat`) is the single source of truth for all three apps: REST for history, send, moderation, inbox and read state, plus a Socket.IO `/chat` namespace for live events. Each frontend keeps its own chat UI but follows one shared wire contract (`docs/chat-api-contract.md`, written in CH-011). All identity hiding happens in the backend serializer; frontends never add names.

**Tech Stack:** NestJS 11, Prisma 6, PostgreSQL 18 (local service), Socket.IO 4, Anthropic SDK (screening), Jest + supertest + socket.io-client (backend). React + Vite + TypeScript + Vitest in all three frontends; TanStack Query in Dolancer and the supervisor portal.

**Spec:** AssignExperts Platform PRD v1.0 §13 (Chat and Moderation), §6.3 (Flow C), §16 (notifications), §17.6 to §17.7, §18.3 to §18.5. Existing design: `docs/chat-module-plan.md`. Existing tickets reused: CH-001 to CH-004 in `documentation/backend-audit/backend-tickets.md`.

## Global Constraints

- Two channels per project, `client` and `internal`. The client channel is never recreated (FR-CH-001/002).
- Client sees `Coordinator`, `[Discipline] Expert`, `Support`, and centred system lines. Never a name, never a doer code (BR-001/002). Doers see other doers as discipline plus doer code (FR-CH-013).
- Coordinator and Support are never screened. Experts are screened for contact details and identity reveals; clients and doer-to-doer for contact details only. Screening fails closed (FR-CH-003 to 010).
- A held message renders nothing to recipients. A client sender sees only "This message is being reviewed." No contact-sharing warning is ever shown to a client (FR-CH-007/008, BR-016/017).
- Body max 4000 chars, history pages of 50, virtualise above 200, rate limit 20 messages per minute per user, Enter sends on desktop and Shift+Enter adds a newline, read-only when Completed or Cancelled.
- System messages never name a doer, disclose payout, or describe sourcing (§13.3 RULE).
- Base path `/api/v1`. Not owned or not visible returns 404. Errors follow the global exception filter. 429 carries `retryAfter`.
- Backend rule (CLAUDE.md): Claude commits on a local branch only. No `git push`, no PR. Same rule applied to the three frontend repos.

## Review Focus

1. **Reconnect after a network drop or token expiry.** A user who was offline must see the messages sent meanwhile, and their queued messages must go out in order exactly once. Tests: CH-008 (expired token gets `chat:error` 401), DL-CH-02 and SP-CH-02 (resend uses the same `clientMessageId`, no duplicate).
2. **A message moderated while the recipient has the thread open.** Approve makes it appear in original time order without a reload; Remove fades it on the sender only. Test: CH-006 e2e "approve delivers in order" plus the frontend upsert tests.
3. **Role or status changes while a thread is open** (project completed, doer removed, QQD to supervisor handover). The composer must switch to read-only or blocked live, and a removed doer must stop receiving events. Tests: CH-002 (`project:updated` emitted, doer rooms left), CH-007 table.
4. **Client-channel events reaching a doer screen that shows only the internal thread** (today's Dolancer bug). Test: DL-CH-01 dispatch filters by channel.
5. **The same user in two tabs or devices.** The sender's other tab resolves "sending" to "sent", and read state syncs. Tests: CH-004 (`chat:read` to `u:<id>`), existing `message:updated` to the user room.

## Decisions taken (confirm or change before execution)

| # | Decision | Why |
|---|---|---|
| D1 | Dolancer gets the **client thread** for experts (tabs "Client" and "Supervisor") | PRD §13.1 puts Experts in the client channel once assigned. The backend already allows it. |
| D2 | Dolancer's regex contact check becomes a **non-blocking hint**; the server-side AI screening decides | PRD FR-CH-009 and Flow C: the message is sent, held and reviewed. A client-side block stops that flow from ever running. |
| D3 | Doer assignment, offers and the QQD-to-supervisor handover endpoints (PRT-002, PRT-004, DO-007) are **out of scope** | They are separate modules. Chat is tested with a dev seed (CH-006) that creates assignments directly. |
| D4 | Unread email after 30 minutes and the Redis adapter (CH-005) are **deferred** | Email needs Resend (NT-002); Redis has no infrastructure yet. In-app notifications are built (CH-010). |
| D5 | New git branch `feature/chat-module` in each repo, cut from the currently checked-out branch | assign-X is on `feature-backend-api-integration`; the others are on `main`. |

---

## Ticket index (23 tickets)

| # | Ticket | Repo | Title | Depends on |
|---|---|---|---|---|
| 1 | CH-006 | Backend | Chat dev seed and e2e test harness | none |
| 2 | CH-007 | Backend | Server-side posting rules per role and project stage | CH-006 |
| 3 | CH-008 | Backend | Socket auth race fix and mid-session token expiry | CH-006 |
| 4 | CH-002 | Backend | Lifecycle system messages and `project:updated` events | CH-007 |
| 5 | CH-004 | Backend | Chat inbox and unread state | CH-006 |
| 6 | CH-010 | Backend | In-app chat notifications with 10-minute batching | CH-004 |
| 7 | CH-003 | Backend | Held-queue stats, bulk moderation and SLA alerts | CH-006 |
| 8 | CH-001 | Backend | Screening mandatory in production, timeout, eval fixtures | none |
| 9 | CH-011 | Backend | Chat API and socket contract document | 1 to 8 |
| 10 | AX-CH-01 | AssignX | Live project state, posting-block reasons, live notifications | CH-002, CH-007, CH-010 |
| 11 | AX-CH-02 | AssignX | Unread dots and mark-as-read | CH-004 |
| 12 | AX-CH-03 | AssignX | Full client chat verification against the local backend | 10, 11 |
| 13 | DL-CH-01 | Dolancer | Realtime layer: channel-aware upserts, auth refresh, join retry | CH-008, CH-002 |
| 14 | DL-CH-02 | Dolancer | Conversation core: paging, virtualisation, offline outbox, read-only, held states | DL-CH-01 |
| 15 | DL-CH-03 | Dolancer | Chat attachments in the composer | DL-CH-02 |
| 16 | DL-CH-04 | Dolancer | Client thread for experts | DL-CH-02 |
| 17 | DL-CH-05 | Dolancer | Contact check becomes a non-blocking hint | DL-CH-02 |
| 18 | DL-CH-06 | Dolancer | Inbox and unread from the backend | CH-004, DL-CH-04 |
| 19 | SP-CH-01 | Supervisor | Realtime: join retry, reconnection, new events | CH-008, CH-002 |
| 20 | SP-CH-02 | Supervisor | Idempotent sends and server-driven posting rules | CH-007 |
| 21 | SP-CH-03 | Supervisor | Moderation: bulk endpoint, server stats, overdue alerts | CH-003 |
| 22 | SP-CH-04 | Supervisor | Staff inbox and unread badges | CH-004 |
| 23 | X-CH-01 | All | Cross-app end-to-end verification (Flow C, handover, read-only, offline) | all |

**Definition of done for every ticket:** its tests are written first and pass, the repo's type check and lint pass on the touched files, the change is verified as described in its Test step, and one commit is made on `feature/chat-module`.

---

## Backend tickets (`D:\assignX`)

Commands: `npx jest <path>`, `npm run test:e2e -- <pattern>`, `npx tsc --noEmit`, `npx eslint <files>`, `npx prettier --check <files>`.

### Task 1 · CH-006 · Chat dev seed and e2e test harness

**Files:**
- Create: `prisma/seed-chat.ts`, `test/chat/chat-harness.ts`, `test/chat/chat.e2e-spec.ts`
- Modify: `package.json` (script `seed:chat`, devDependency `socket.io-client`), `test/jest-e2e.json` if needed

**Interfaces:**
- Produces: `seedChatFixtures(prisma): Promise<ChatFixtures>`, where `ChatFixtures = { users: Record<'client'|'supervisor'|'qqd'|'support'|'admin'|'doerDesign'|'doerWriting', {id, email}>, projects: { active: string; prePayment: string; completed: string } }`. Also `createChatTestApp(): Promise<{ app, url, prisma, fixtures, tokenFor(role), socketFor(role): Promise<Socket> }>` and `ScreeningStub` (`setVerdict(v)`).
- The active project is `IN_PROGRESS` with the supervisor assigned and two `ProjectDoer` rows (`ACCEPTED`, disciplines `Design` and `Writing`, doer codes `D-1001` and `D-1002`). The pre-payment project is `AWAITING_QUOTE`. The completed project is `COMPLETED`.

- [ ] Step 1: Write `chat.e2e-spec.ts` with: "client sends, doer receives `message:new` labelled Client"; "held expert message is invisible to the client history and socket"; "approve delivers in original time order"; "completed project returns 422 on send".
- [ ] Step 2: Run `npm run test:e2e -- chat`. Expected: FAIL (harness missing).
- [ ] Step 3: Implement the harness against a separate database, `assignx_chat_test` on the local Postgres (never `assignx_dev`). Run `prisma migrate deploy` once per run and truncate chat tables between tests. Screening is replaced by `ScreeningStub`. `seed:chat` runs the same fixtures against the dev database for manual testing and records the generated test credentials in the seed file's output file `prisma/seed-chat.out.json` (git-ignored).
- [ ] Step 4: Run `npm run test:e2e -- chat`. Expected: PASS (4 tests).
- [ ] Step 5: Commit `test(chat): add chat seed and e2e harness`.

### Task 2 · CH-007 · Server-side posting rules per role and project stage

**Files:** Modify `src/modules/chat/chat-access.service.ts`, `chat.types.ts`, `chat.service.ts` (`getChatMeta`). Test: `chat-access.service.spec.ts`.

**Interfaces:**
- Produces: `ChatAccess.blocked: Partial<Record<ChatChannel, WriteBlockReason>>`, where `WriteBlockReason = 'read_only' | 'not_coordinator_yet' | 'coordinator_handed_over' | 'no_open_ticket' | 'read_only_role'`. `getChatMeta` returns `channels.client.blockedReason` and `channels.internal.blockedReason` (`null` when sendable).
- Pre-payment statuses: `UNDER_REVIEW, AWAITING_QUOTE, AWAITING_PAYMENT`. Post-payment active: `IN_PROGRESS, IN_REVIEW, DELIVERED, REVISION_REQUESTED`. Read-only: `DRAFT, COMPLETED, CANCELLED`.

| Role | client write | internal write |
|---|---|---|
| Client (owner) | any non-read-only status | never (cannot read) |
| QQD | pre-payment only, else `coordinator_handed_over` | never, `read_only_role` |
| Supervisor (assigned) | post-payment only, else `not_coordinator_yet` | post-payment only |
| Support | only while a `SupportTicket` with this `projectId` has status other than `Resolved`, else `no_open_ticket` | never, `read_only_role` |
| Doer (accepted) | post-payment only | post-payment only |
| Admin, Founder | never, `read_only_role` | never |

- [ ] Step 1: Add a table-driven test, `it.each` over role × status × channel, asserting `writable` and `blocked`. This includes "QQD in IN_PROGRESS gets coordinator_handed_over" and "Support with a Resolved ticket gets no_open_ticket".
- [ ] Step 2: Run `npx jest chat-access`. Expected: FAIL.
- [ ] Step 3: Implement. A send to a blocked channel returns 403 `Not permitted` (read-only stays 422).
- [ ] Step 4: Run `npx jest src/modules/chat` plus an e2e case "QQD cannot post after payment". Expected: PASS.
- [ ] Step 5: Commit `feat(chat): enforce posting rules per role and stage`.

### Task 3 · CH-008 · Socket auth race fix and mid-session token expiry

**Files:** Modify `src/modules/chat/chat.gateway.ts`. Test: `test/chat/chat-socket.e2e-spec.ts`.

**Interfaces:**
- `handleConnection` stores `client.data.auth: Promise<JwtPayload | null>`. Every handler awaits it before running, so a `chat:join` sent immediately after `connect` is answered `ok`, not 401.
- Each event checks the token's `exp`. When it has passed, the server emits `chat:error {status: 401, message: 'Session expired'}` and disconnects (frontends already refresh on this).
- `chat:join` ack data stays `getChatMeta(...)` (now with `blockedReason`).

- [ ] Step 1: Tests: "join sent in the same tick as connect succeeds"; "token expiring mid-session yields chat:error 401 on next event"; "unauthenticated join acks 401".
- [ ] Step 2: Run, expected FAIL on the first two.
- [ ] Step 3: Implement.
- [ ] Step 4: Run, expected PASS.
- [ ] Step 5: Commit `fix(chat): socket handlers wait for auth; expire sessions mid-socket`.

### Task 4 · CH-002 · Lifecycle system messages and `project:updated` events

**Files:**
- Create: `src/modules/chat/chat-lifecycle.service.ts`, migration `add_message_system_event_id`
- Modify: `chat.module.ts` (export), `chat.service.ts` (`postSystemMessage` takes `eventId`), `src/modules/work/work.service.ts` (`task_submitted` on non-draft submit), the payments capture handler (`payment_confirmed`, if it updates project status)
- Test: `chat-lifecycle.service.spec.ts`

**Interfaces:**
- Produces: `ChatLifecycleService.onProjectEvent(projectId: string, event: SystemEvent, opts?: { discipline?: string; eventId?: string }): Promise<void>`. It posts the system message idempotently on the unique `messages.system_event_id`, then calls `notifyProjectChanged`.
- Produces: `ChatLifecycleService.notifyProjectChanged(projectId: string): Promise<void>`. It emits `project:updated {projectId, status, readOnly}` to every audience room of the project. Any doer no longer `ACCEPTED` or `COMPLETED` is removed from `p:<id>:*:doer` rooms via `server.in('u:<doerId>').socketsLeave(...)` and receives `chat:access-revoked {projectId}`.
- Future modules (quote, assignment, delivery, approval, cancel, flag) call `onProjectEvent`; there are no call sites for them yet because those endpoints do not exist (see D3).

- [ ] Step 1: Tests: same `eventId` twice gives one message; `expert_assigned` with `Design` gives "A design expert has been allotted to your project"; `project:updated` emitted to the client, doer and staff rooms; a removed doer's sockets leave rooms.
- [ ] Step 2: Run, expected FAIL.
- [ ] Step 3: Implement and wire the two existing call sites.
- [ ] Step 4: `npx jest src/modules/chat src/modules/work`, expected PASS. An e2e case: submitting a task posts "Task submitted".
- [ ] Step 5: Commit `feat(chat): lifecycle system messages and project:updated events`.

### Task 5 · CH-004 · Chat inbox and unread state

**Files:**
- Create: migration `add_chat_reads`, `src/modules/chat/chat-inbox.service.ts`, `dto/chat-inbox.dto.ts`
- Modify: `chat.controller.ts`, `chat.module.ts`
- Test: `chat-inbox.service.spec.ts`, e2e

**Interfaces:**
- Table `chat_reads(user_id, project_id, channel, last_read_message_id, last_read_at)`, primary key `(user_id, project_id, channel)`.
- `GET /chat/inbox` returns `{ items: InboxItem[]; totalUnread: number }`, where `InboxItem = { projectId, projectCode, title, status, channel: 'client'|'internal', last: { id, senderLabel: string|null, preview: string /* ≤120 chars */, createdAt, kind } | null, unreadCount: number, updatedAt }`. It has one item per readable channel:
  - Client: own projects, client channel.
  - Doer: accepted projects, both channels.
  - Supervisor: assigned projects, both channels.
  - QQD: pre-payment projects, client channel.
  - Support and Admin: an empty list.
  - Sorted by `updatedAt` descending, limit 100.
- `POST /projects/:id/chat/read` with `{ channel, lastReadMessageId }` returns 204 and emits `chat:read {projectId, channel, unreadCount: 0}` to `u:<self>`.
- Unread means: visible to the viewer (same rule as `visibilityWhere`), not the viewer's own message, and created after `last_read_at`. Never exposed to other participants.

- [ ] Step 1: Tests: held messages are not counted for recipients; own messages are not counted; read resets the count; client never gets an `internal` item; the preview uses the audience label.
- [ ] Step 2: Run, expected FAIL. Step 3: Implement. Step 4: Run unit and e2e, expected PASS.
- [ ] Step 5: Commit `feat(chat): inbox and unread state`.

### Task 6 · CH-010 · In-app chat notifications with 10-minute batching

**Files:** Create `src/modules/chat/chat-notifier.service.ts`. Modify `chat.service.ts` (call after `publishVisible` and approve). Test: `chat-notifier.service.spec.ts`.

**Interfaces:**
- `ChatNotifier.onVisibleMessage(message: MessageWithRelations): Promise<void>`. Recipients:
  - Client channel: the client, accepted doers and the assigned supervisor.
  - Internal channel: accepted doers and the supervisor.
  - Never the sender. System messages notify the client only.
- For each recipient: if an unread `notifications` row with `category='messages'` and the same `projectId` was created less than 10 minutes ago, update its `message` to "N new messages"; otherwise create one. Titles:
  - Client: "New message".
  - Doer: "New message from supervisor" when the sender is the coordinator, else "New message".
  - `actionRoute` is per app: client `/projects/<code>`, doer `/work/<id>`, staff `/projects/<id>`.
- Emit `notification:new {id, category:'messages', projectId}` to `u:<recipient>`.

- [ ] Step 1: Tests: 3 messages within 10 minutes give 1 notification with "3 new messages"; the sender is never notified; held messages notify nobody until approved.
- [ ] Steps 2 to 4: FAIL, implement, PASS.
- [ ] Step 5: Commit `feat(chat): batched in-app message notifications`.

### Task 7 · CH-003 · Held-queue stats, bulk moderation and SLA alerts

**Files:**
- Create: `src/modules/chat/chat-sla.service.ts`, migration `add_message_sla_flags` (`sla_notified_at`, `sla_escalated_at`)
- Modify: `chat.controller.ts`, `chat.service.ts`, `dto/chat.dto.ts`
- Test: `chat-sla.service.spec.ts`, e2e

**Interfaces:**
- `GET /portal/messages/held/stats` (Supervisor scoped, QQD, Support, Admin) returns `{ count, oldestAgeSeconds, overdueCount /* >15 min */, byReason: { contact_details, identity_reveal, screening_unavailable } }`.
- `POST /portal/messages/moderate` with `{ ids: string[] /* 1..50 */, action: 'approve'|'remove', note?: string }` returns `{ results: { id, ok: boolean, error?: string }[] }`. Each id goes through the existing `moderate()`, including the audit.
- `ChatSlaService` runs every 60 s when `CHAT_SLA_JOB_ENABLED=true` (default true; false in tests):
  - Held more than 15 minutes with `sla_notified_at` null: notify the assigned supervisor, emit `moderation:overdue {id, projectId, ageSeconds}` to `moderation` and `u:<supervisor>`, and set `sla_notified_at`.
  - Held more than 30 minutes with `sla_escalated_at` null: notify all QQD users and set `sla_escalated_at`.

- [ ] Step 1: Tests: fake clock at 16 minutes notifies the supervisor once; at 31 minutes escalates to QQD once; bulk with one already-moderated id returns a mixed `ok`.
- [ ] Steps 2 to 4: FAIL, implement, PASS.
- [ ] Step 5: Commit `feat(chat): held stats, bulk moderation, SLA alerts`.

### Task 8 · CH-001 · Screening mandatory in production, timeout, eval fixtures

**Files:** Modify `src/config/configuration.ts` (or the env validation), `.env.example`, `chat-screening.service.ts`. Create `test/screening/screening.eval-spec.ts`. Test: config spec.

**Interfaces:**
- When `NODE_ENV=production` and `CHAT_SCREENING_ENABLED!=='true'` or `ANTHROPIC_API_KEY` is missing, boot throws `Chat screening must be enabled in production`.
- `.env.example` sets `CHAT_SCREENING_ENABLED=true`. The default `CHAT_SCREENING_TIMEOUT_MS` changes to 2000.
- The eval spec runs only when `ANTHROPIC_API_KEY` is set (`describe.skip` otherwise). Fixtures:
  - AC-03: name, city, university, platform.
  - AC-04: spelled-out digits, "name at domain dot com", homoglyph email.
  - A poster brief with a phone number.
  - A client introducing themselves to the coordinator.
  - It reports recall and false positives.

- [ ] Steps 1 to 4: config test FAIL, implement, PASS. The eval runs only if you provide a key.
- [ ] Step 5: Commit `feat(chat): require screening in production`.

### Task 9 · CH-011 · Chat API and socket contract document

**Files:** Create `docs/chat-api-contract.md`. Modify `docs/chat-module-plan.md` §6 (mark what is done), `documentation/backend-audit/backend-tickets.md` (add CH-006 to CH-011 and update statuses), `CLAUDE.md` features table (chat spec link).

Content: every REST endpoint (request, response, errors); every socket event in both directions with the payload per audience; rooms; the status vocabulary (`sending|sent|in_review|blocked|held|removed`); `blockedReason` values; the reconnect and catch-up recipe; and the idempotent resend rule. Test: every endpoint and event in the doc is grep-matched against the controller and gateway (manual check listed in the commit).

- [ ] Commit `docs(chat): API and socket contract`.

---

## AssignX tickets (`D:\asignX frontend apps\assign-X`, client)

Commands: `npm run typecheck`, `npm run lint`, `npm test`, `npm run check:copy`. Browser check with the dev server against the local backend and `seed:chat` users.

### Task 10 · AX-CH-01 · Live project state, posting-block reasons, live notifications
**Files:** Modify `src/services/realtime.ts` (`onProjectUpdated`, `onNotification` listeners), `src/hooks/useProjectChat.ts` (refetch meta on `project:updated`), `src/services/chatService.ts` (`ChatMeta.blockedReason`), `src/components/chat/ChatThread.tsx` (banner copy per reason, neutral), `src/context/AppContext.tsx` (reload notifications on `notification:new`), the project detail page (refetch on `project:updated`).
**Tests:** Vitest. A `project:updated` with `readOnly:true` disables the composer and shows "This conversation is closed. You can still read it."; `notification:new` triggers one notification reload. **Verify:** in the browser, completing the project from the backend flips the composer live.

### Task 11 · AX-CH-02 · Unread dots and mark-as-read
**Files:** `src/services/chatService.ts` (`getInbox`, `markRead`), `useProjectChat.ts` (mark read when the newest visible message changes and the tab is visible, debounced 1 s), `components/project/ProjectCard.tsx` (dot when `unreadCount>0`), dashboard (`totalUnread`).
**Tests:** markRead is called once per new latest message and not for own messages; the dot renders from inbox data. **Verify:** a message from the supervisor shows a dot on the dashboard, and opening the thread clears it.

### Task 12 · AX-CH-03 · Full client chat verification
Browser run against the local backend: send and receive, offline queue, held-own "being reviewed" (with screening on, or using the harness stub), approve appears in order, remove is never seen, system messages centred, attachments, read-only, 200+ message virtualisation, no contact warning anywhere (grep the copy guard). Fix whatever fails. Commit fixes only.

## Dolancer tickets (`D:\asignX frontend apps\Dolancer`, doer)

Commands: `npm run typecheck`, `npm run lint`, `npm test`, `npm run check:copy`, `npm run check:secrets`.

### Task 13 · DL-CH-01 · Realtime layer
**Files:** `src/lib/realtime.ts`.
- Dispatch by `projectId` and `channel`.
- `useThreadStream(projectId, channel, handlers: { onUpsert(msg), onRemoved(id) })`.
- `chat:error` 401: refresh the token, then reconnect.
- `chat:join` with ack and the retry/backoff used in AssignX.
- Listen to `project:updated`, `chat:access-revoked`, `chat:read` and `notification:new`.
- Remove the never-emitted `doer-project:updated` and `offer:*` listeners, or keep them as no-ops only if other code depends on them.

**Tests:** client-channel events never reach an internal listener; the 401 path reconnects once; the join retries on 401.

### Task 14 · DL-CH-02 · Conversation core
**Files:** `src/features/chat/api.ts` (`fetchMessagePage` with 50 per page and the cursor; drop the 10×100 preload; `sendMessage(projectId, channel, body, clientMessageId, attachmentIds)`), `src/features/chat/outbox.ts` (port of AssignX `chatOutbox`), `src/features/chat/Conversation.tsx`. Behaviour:
- Infinite query, with older pages loading on upward scroll.
- Virtualised above 200 messages.
- Socket upserts instead of a full refetch.
- Optimistic "sending" state.
- Read-only banner from meta.
- `blockedReason` banner.
- Held own message: "Blocked for review (reason)".
- Removed own message fades over 400 ms, then disappears.

**Tests:** upsert by id or `clientMessageId`; the offline queue flushes in order with stable ids; the read-only meta disables the composer.

### Task 15 · DL-CH-03 · Chat attachments
**Files:** `Conversation.tsx` (attach button, chips, remove), `api.ts` (upload before send, ids reused on retry). Limits come from the backend allowlist and 50 MB.
**Tests:** a disallowed type is rejected client-side; a retry does not re-upload.

### Task 16 · DL-CH-04 · Client thread for experts
**Files:** `src/features/work/WorkbenchPage.tsx` (tabs "Client" and "Supervisor", default "Client" once work is underway), `Conversation` takes a `channel` prop, the label mapping (the client shows as "Client"; own messages unlabeled; other experts as "Design Expert · D-1002").
**Tests:** the client tab posts to `/messages`; the supervisor tab posts to `/internal-messages`; an `identity_reveal` hold shows its reason.

### Task 17 · DL-CH-05 · Contact check becomes a non-blocking hint
**Files:** `Conversation.tsx`, `src/lib/input-safety.ts` (keep the detector, stop gating `canSend`).
**Tests:** a draft with a phone number can be sent and shows the hint "Messages with contact details are checked before delivery".

### Task 18 · DL-CH-06 · Inbox and unread
**Files:** `features/chat/api.ts` (`fetchInbox` uses `GET /chat/inbox`; the N+1 is removed), `features/messages/MessagesPage.tsx`, `features/messages/queries.ts`, `stores/useChatReadStore` (replaced by server read state), the AppShell badge from `totalUnread`, and mark-read on view.
**Tests:** inbox mapping for both channels; the badge updates on `chat:read`.

## Supervisor portal tickets (`D:\asignX frontend apps\AssignX-supervisor`)

Commands: `npm run typecheck`, `npm run lint`, the repo's test scripts, `npm run check:security`.

### Task 19 · SP-CH-01 · Realtime
**Files:** `src/lib/realtime.ts`.
- `chat:join` with ack and retry.
- Reconnection without the 5-attempt cap (backoff max 10 s), with a catch-up refetch of open threads on reconnect.
- Handle `project:updated` (invalidate project and meta), `moderation:overdue` (invalidate held and stats), `notification:new` and `chat:read`.
- Stop listening for the never-emitted `queue:changed`, or leave it documented as future.

**Tests:** `applyChatEvent` and the join-retry unit tests.

### Task 20 · SP-CH-02 · Idempotent sends and server-driven posting rules
**Files:** `src/api/rest-adapter.ts` (`sendRestMessage` accepts a `clientMessageId`), `src/features/projects/ChatThread.tsx` (the offline queue item keeps its id across flushes), `src/lib/config.ts` (`chatPostBlockReason` prefers the server `blockedReason` and keeps the local rules only as a fallback).
**Tests:** a flush after a timed-out send reuses the id; the server reason maps to the existing copy.

### Task 21 · SP-CH-03 · Moderation
**Files:** `src/api/rest-adapter.ts` (`moderateRestMessagesBulk` uses `POST /portal/messages/moderate`; `fetchHeldStats`), `features/moderation/ModerationPage.tsx` (overdue highlight from the server), `features/shell/useBadges.ts` (held count from stats).
**Tests:** the bulk result maps per id; the badge reads `count`.

### Task 22 · SP-CH-04 · Staff inbox and unread
**Files:** an API hook for `/chat/inbox`, an unread count on the project list rows and per-channel tabs in `ProjectWorkspace.tsx`, and mark-read on the visible thread.
**Tests:** mapping and badge.

## Task 23 · X-CH-01 · Cross-app end-to-end verification

Run the backend (`start:dev`, seeded) and all three dev servers. Walk through:

1. **Flow C:** the expert sends a phone number in the client thread, it is held, the client sees nothing, the supervisor approves, and the client sees it in order. Repeat with Remove.
2. **Pre-payment:** QQD chats with the client. After the status changes to `IN_PROGRESS`, the QQD composer blocks and the supervisor can post in the same thread.
3. **Multi-doer labels:** the client sees "Design Expert" and "Writing Expert"; the doers see the codes.
4. **Read-only:** completing the project flips all three composers live.
5. **Offline:** queue messages in each app, reconnect, and they arrive once and in order.
6. **Unread and notifications:** the counts are correct in all three apps.

Record the results in `docs/chat-e2e-verification.md`. Fix any defects, each with its own commit.

---

## Self-review notes

- **PRD coverage:** §13.1 → CH-007, DL-CH-04. §13.2 labels → existing serializer, DL-CH-04. §13.3 → CH-002. §13.4 → CH-001, DL-CH-05. §13.5 → existing, plus DL-CH-02 and SP-CH-03. §13.6 → DL-CH-02 (paging, virtualisation, offline), CH-008. §16 chat notifications → CH-010 (email deferred, D4). FR-CH-011 → CH-003. FR-CH-012 → existing (no hard delete).
- **Not covered, by decision:** doer assignment and handover endpoints (D3), unread email (D4), Redis (D4), read receipts (not V1), Support posting in the client thread from the portal's ticket screen (skipped by the user on 2026-12-18; the backend rule in CH-007 still applies), Dolancer offer-invitation threads (offers module, D3).
