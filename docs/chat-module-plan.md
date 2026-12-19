# Chat Module: Implementation Plan

Source: PRD v1.0, §13 (Chat and Moderation), §17.5 to §17.7 (data model), §18.3 to §18.5 (API), BR-001/002/014 to 017, AC-03 to AC-08 and AC-29.

## 1. What the PRD requires

| Area | Requirement |
|---|---|
| Channels | Every project has exactly **two** channels: `client` (client, coordinator, experts) and `internal` (supervisor and doers). The client channel is never recreated; the QQD to Supervisor handover happens in the same thread under the same "Coordinator" label (FR-CH-001/002). |
| Read-only | `COMPLETED` and `CANCELLED` projects are read-only for everyone. |
| Labels | Client sees `Coordinator`, `[Discipline] Expert`, `Support`, and centred system messages. Internal role names, doer names and IDs are never exposed (BR-002/003). Doers never learn client identity (BR-001). Doers see each other as discipline plus doer code (FR-CH-013). |
| Screening | Claude Haiku on every screened message, with no regex pre-filter. Coordinator and Support messages are **never** screened. Experts are screened for contact details **and** identity reveals. Clients and doer-to-doer internal messages are screened for contact details only. Screening **fails closed** (FR-CH-003 to 010). |
| Held messages | Held **before** delivery, never delivered and then retracted. Recipients see nothing (no gap or placeholder). A client sender sees a neutral "being reviewed" state with no reason. An expert sender sees the explicit block reason. Staff see the full message, the reason, and Approve/Remove actions (FR-CH-006/007, BR-016). |
| Moderation | Supervisor (on assigned projects), Support, QQD and Admin can approve or remove. An approved message appears in its original time order. Every decision is audited. Full history is retained, including removed messages (FR-CH-011/012, AC-32). |
| Transport | WebSocket with polling fallback (Socket.IO). The server timestamp is authoritative. History loads in pages of 50. Bodies are capped at 4000 chars. The rate limit is 20 messages per minute per user. Offline queueing is idempotent via a client message id. No read receipts or typing indicators in V1. |
| System messages | A fixed template set (§13.3) that never names a doer, payout or sourcing. |

## 2. Gaps in the current codebase

* There are no `messages` or `project_doers` tables, so there is no way to know which doer is on a project.
* `Project.supervisorId` points at the `supervisors` table. A supervisor's login is `Supervisor.userId`, which is used for chat access.
* `ProjectStatus` has no `AWAITING_PAYMENT` yet. Chat only needs "writable vs read-only", so it does not depend on the full lifecycle. `DRAFT` projects have no chat.
* Existing uploads go to `uploads/`, which is served publicly. Chat files must stay private (they may sit on a held message), so they go to a non-public `storage/` folder and are served only through an access-checked endpoint.
* There is no WebSocket or LLM dependency. Added: `@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io`, `@anthropic-ai/sdk`, `zod`.

## 3. Schema changes (`prisma/schema.prisma`)

New enums: `ChatChannel`, `MessageSenderRole`, `MessageState` (`PENDING`, `DELIVERED`, `HELD`, `APPROVED`, `REMOVED`), `HeldReason` (`CONTACT_DETAILS`, `IDENTITY_REVEAL`, `SCREENING_UNAVAILABLE`), `ProjectDoerStatus`, `LiabilityDecision`, `DoerPayoutStatus`, `AttachmentKind`.

New tables:

* **`messages`** (PRD §17.6) has `project_id`, `channel`, `sender_role`, `sender_id` (INTERNAL), `discipline`, `body`, `state`, `held_reason`, `screening_note` (INTERNAL), `system_event`, `client_message_id` (idempotency, unique per sender), `screened_at`, `moderated_by`, `moderated_at`, `moderation_note`, and `created_at` (ordering).
  * Indexes: `(project_id, channel, created_at)` for history and `(state, created_at)` for the moderation queue.
  * "Exactly one channel of each type" is structural: a channel is identified by `(project_id, channel)`, so no thread table is needed.
* **`project_doers`** (PRD §17.5) is the multi-doer join table. Chat uses `status IN (ACCEPTED, COMPLETED)` to decide expert participation and `discipline` for the label.

Changed tables:

* **`project_attachments`** gains `message_id`, `kind` (default `BRIEF`), `uploaded_by_role` and `storage_key`. All are nullable or defaulted, so existing rows are safe.

`PENDING` is the state between persisting and the screening verdict. It is invisible to recipients, so a crash mid-screen still fails closed.

## 4. Module layout (`src/modules/chat/`)

| File | Responsibility |
|---|---|
| `chat.module.ts` | Wiring |
| `chat-access.service.ts` | Policy layer: resolves the caller's participation (`client`, `expert`, `coordinator`, `support`, `observer`) and the readable, writable and moderatable channels per project. Not-owned projects return 404 (PRD §18.7). |
| `chat-screening.service.ts` | Decides whether a message is screened, then calls Claude Haiku (`claude-haiku-5-5`) with structured output (`allow` / `hold` with reason), the project category, and the last 5 messages. It uses a timeout, holds on any error, refusal, missing key or unparseable output, and logs no message bodies. |
| `chat.serializer.ts` | Pure functions that shape a message per audience (`client`, `doer`, `staff`). This is the only place labels are computed and INTERNAL fields are dropped, and it is covered by unit tests. |
| `chat.service.ts` | History (cursor pagination, 50 per page), send (rate limit, idempotency, attachments, persist, screen, publish), moderation queue, moderation decisions (audited), system messages, and attachment upload and download. |
| `chat-realtime.service.ts` | Holds the Socket.IO server and fans out per-audience payloads to rooms. This breaks the service and gateway cycle. |
| `chat.gateway.ts` | Socket.IO namespace `/chat`: JWT handshake auth, `chat:join`, `chat:leave` and `chat:send` (with ack). |
| `chat.controller.ts` | REST endpoints (below) |
| `dto/*` | Validation |

### REST (under `api/v1`)

| Method | Path | Who |
|---|---|---|
| GET | `/projects/:id/chat` | Any participant: channel access, read-only flag, own label |
| GET, POST | `/projects/:id/messages` | Client channel history and send |
| GET, POST | `/projects/:id/internal-messages` | Internal channel (supervisor, QQD, doers) |
| POST | `/projects/:id/chat/attachments` | Upload a chat file (multipart) before sending |
| GET | `/projects/:id/chat/attachments/:attachmentId` | Access-checked download. 404 if the message is not visible to the caller. |
| GET | `/portal/messages/held` | Moderation queue (supervisor scoped to own projects) |
| POST | `/portal/messages/:id/moderate` | `{ action: approve | remove, note? }` |

### Socket.IO (`/chat` namespace)

* **Auth:** `io(url + '/chat', { auth: { token } })`.
* **Client to server:**
  * `chat:join {projectId}` joins the audience rooms for each readable channel.
  * `chat:leave {projectId}` leaves them.
  * `chat:send {projectId, channel, body, clientMessageId, attachmentIds}` returns the same result as the REST send through the ack.
* **Server to client:**
  * `message:new` delivers a new or approved message to its recipients.
  * `message:updated` tells the sender their message's state resolved (`sent` or `in_review`).
  * `message:removed` tells the sender their message was removed (the UI fades it out over 400ms).
  * `moderation:held` reaches staff and the assigned supervisor.
* **Rooms:**
  * `p:{projectId}:{channel}:{audience}` for messages, with audience one of client, doer or staff.
  * `u:{userId}` for sender-only updates.
  * `moderation` for the QQD, Support and Admin queue feed.

## 5. Send flow

1. Run access checks: the channel is writable and the project is not read-only. Admin/Founder can read and moderate but not send (permission matrix).
2. Apply the rate limit: at most 20 messages by this sender in the last 60s, otherwise 429.
3. Idempotency: if `(sender, clientMessageId)` already exists, return it.
4. Validate attachments: they belong to this project, were uploaded by the caller, and are not yet attached.
5. Persist the message as `PENDING` if it needs screening, otherwise `DELIVERED`.
6. Screen and update to `DELIVERED` or `HELD` with a reason.
7. Publish:
   * **Delivered:** to every audience room (excluding the sender's own copy) and to the sender as `sent`.
   * **Held:** only to the sender (client gets a neutral caption, expert gets the reason) and to the moderators. Recipients get nothing.

## 6. Out of scope for this pass (follow-ups)

The current contract for all three apps is `docs/chat-api-contract.md`. Status as of 2026-12-19:

Done:

* Screening is required in production: the app refuses to start without `CHAT_SCREENING_ENABLED=true` and `ANTHROPIC_API_KEY` (CH-001). Timeout default 2000 ms. A live eval for AC-03/AC-04 runs with `npm run test:screening-eval`.
* Lifecycle system messages: `ChatLifecycleService.onProjectEvent()` posts idempotently and emits `project:updated` (CH-002). Wired to task submission; quote, payment, assignment, delivery, approval, flag and cancel call it when those modules exist.
* Held-queue stats, bulk moderation and the 15/30-minute SLA alerts (CH-003).
* Inbox and unread state (`GET /chat/inbox`, `POST /projects/:id/chat/read`, `chat:read`) (CH-004).
* Posting rules per role and project stage, with `blockedReason` (CH-007).
* Socket handlers wait for authentication; an expired token ends the socket (CH-008).
* Batched in-app chat notifications and `notification:new` (CH-010).
* The project statuses `AWAITING_QUOTE`, `AWAITING_PAYMENT` and `DELIVERED` exist in the schema.

Still open:

* Email for messages unread after 30 minutes, and quiet hours (needs the email provider, NT-002/NT-005).
* Virus scanning of chat attachments.
* A Redis adapter for Socket.IO when running more than one API instance (CH-005).
