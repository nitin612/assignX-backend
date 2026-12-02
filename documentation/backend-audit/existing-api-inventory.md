# Existing API Inventory

**Audit date:** 2026-12-01
**Backend:** `D:\assignX` (NestJS 11, Prisma 6, PostgreSQL). Global prefix `api/v1` (see `src/main.ts`, `src/config/configuration.ts`).
**PRD:** AssignExperts Platform PRD v1.0 (§18 API surface).

Every endpoint the backend exposes today is listed below, with its real behaviour checked against the PRD and against what the two frontends call. "Exists" does not mean "complete": each row was read down to the service method.

## Status legend

| Status | Meaning |
|---|---|
| **Complete** | Meets the PRD requirement it serves. No ticket needed. |
| **Partial** | Works but is missing PRD-required logic, validation or security. Linked ticket covers only the missing part. |
| **Non-compliant** | Works, but contradicts a PRD rule (security, anonymity, business rule). Must change before launch. |
| **Legacy / to retire** | Serves a frontend model the PRD replaces. Keep only until the replacement ships. |
| **Not in PRD** | Called by a frontend but not part of PRD V1. Needs a product decision. |

---

## 1. Health (`src/modules/health`)

| Method | Path | Auth | Status | Notes | Ticket |
|---|---|---|---|---|---|
| GET | `/api/v1/health` | Public | Complete | DB ping. Not a PRD endpoint; operational. | None |

## 2. Authentication (`src/modules/auth/auth.controller.ts`, `auth.service.ts`)

| Method | Path | Auth | Status | Verified behaviour and gaps | Ticket |
|---|---|---|---|---|---|
| POST | `/auth/register` | Public | **Non-compliant** | Accepts `role` from the request body (`RegisterDto.role`, any `Role` enum value including `FOUNDER`, `ADMIN`, `QQD`). Anyone can self-register as founder. Password-based. The age gate only runs when DOB is supplied, and DOB is optional. No email ownership proof (no OTP required before account creation). Cross-surface uniqueness is checked. | FND-001, AUTH-002 |
| POST | `/auth/login` | Public | Partial | Email and password login. PRD V1 specifies passwordless email OTP. `expectedRole` is optional, so a doer can log into AssignX. Returns tokens in the JSON body (NFR-011 requires HTTP-only cookies). Issues a random `tempToken` on 2FA but never stores it. | AUTH-002, AUTH-003, AUTH-005 |
| POST | `/auth/social` | Public | **Non-compliant** | Does **not** verify `idToken`. Any caller can pass any `email` and receive a session for that account (full account takeover). Creates CLIENT accounts with no age gate or cross-surface check. | AUTH-006 |
| POST | `/auth/request-code` | Public | Partial | Generates the OTP with `Math.random`, stores a bcrypt hash and expires it in 10 minutes. The identical response is correct. **The code is never sent**: it is only logged (`[AUTH-DEV] OTP code ...`). No resend cooldown and no rate limit. | AUTH-001 |
| POST | `/auth/verify-code` | Public | Partial | Checks the attempt counter (5) and consumes the code. Logs **any** existing user in, regardless of surface (a doer can obtain a session through the AssignX flow). For a new email it returns `userExists:false` but there is no follow-up endpoint that creates the account against the verified OTP. | AUTH-002 |
| POST | `/auth/check-identity` | Public | Partial | Works. It returns `registeredRole` (for example `QQD`), which leaks internal role names and enables account enumeration. Not rate limited. | AUTH-002, FND-007 |
| POST | `/auth/forgot-password` | Public | Not in PRD | Password model. The token is only logged and never emailed. | AUTH-002 (decision) |
| POST | `/auth/reset-password` | Public | Not in PRD | Password model. Existing sessions are not revoked after a reset. | AUTH-002 (decision) |
| POST | `/auth/2fa/setup` | JWT | Not in PRD | TOTP setup. Sends the otpauth secret to a third-party QR service (`api.qrserver.com`), which leaks the TOTP secret. | AUTH-005 |
| POST | `/auth/2fa/enable` | JWT | Not in PRD | Stores backup codes in plaintext. | AUTH-005 |
| POST | `/auth/2fa/validate` | Public | **Non-compliant** | Needs only `email` and `code`. It does not check `tempToken`, so the password step is bypassed. It also issues full tokens. | AUTH-005 |
| POST | `/auth/refresh` | Public | Partial | Refresh tokens are stored **raw** in the `token_hash` column. No rotation. | AUTH-003 |
| POST | `/auth/logout` | Public | Partial | Revokes one refresh token. The access JWT stays valid for 24h. There is no `logout-all` endpoint. | AUTH-003, AUTH-004 |
| GET | `/auth/me` | JWT | Partial | Returns the user. PRD `/api/session` also needs onboarding state and role-scoped data. Duplicates `GET /users/me`. | AUTH-004 |

## 3. Users and settings (`src/modules/users`)

| Method | Path | Auth | Status | Verified behaviour and gaps | Ticket |
|---|---|---|---|---|---|
| GET | `/users/me` | JWT | **Non-compliant** | Returns hard-coded fabricated data: `clientTier:'ENTERPRISE'`, `escrowProtection:'100% Safeguarded'` (BR-034 forbids the word escrow), `activeSupervisorsCount:4`, and a fake `accountManager` (Arjun Mehta, with phone and email). Also returns the full `doerProfile` (`fyPaidTotalInr` and others) unfiltered. | FND-008, ACC-001 |
| PUT | `/users/me/personal-info` | JWT | Partial | Allows changing `phoneE164` without the cross-surface check (DB unique gives a generic 409) and without a WhatsApp re-verification. No segment, business name or WhatsApp opt-in fields. | ACC-001 |
| POST | `/users/me/avatar` | JWT | Not in PRD | Accepts an arbitrary URL. Clients have no avatar in the PRD. | ACC-001 |
| PUT | `/users/me/password` | JWT | Not in PRD | Password model. | AUTH-002 (decision) |
| GET | `/users/me/company` | JWT | Partial | Business name, GSTIN, address. GSTIN is not validated. | ACC-001, PAY-003 |
| PUT | `/users/me/company` | JWT | Partial | Same as above. It can change `currency` at any time (PRD: only before the first quote). | ACC-001 |
| GET | `/users/me/sessions` | JWT | Partial | Lists refresh tokens. `isCurrent` is guessed (`index === 0`). It fabricates fallback `device:'Chrome on Windows 11'` and `location:'Mumbai, India'`. `userAgent`/`ipAddress` are never populated at token creation. | AUTH-004 |
| DELETE | `/users/me/sessions/:id` | JWT | Partial | Revokes the refresh token only. | AUTH-004 |
| GET | `/users/me/payment-methods` | JWT | Not in PRD | Saved cards/netbanking (brand, last4, expiry). | PAY-005 |
| POST | `/users/me/payment-methods` | JWT | Not in PRD | Client-supplied card metadata. Conflicts with NFR-018's intent. | PAY-005 |
| PATCH | `/users/me/payment-methods/:id/set-default` | JWT | Not in PRD | "Default for escrow funding" (escrow wording). | PAY-005 |
| DELETE | `/users/me/payment-methods/:id` | JWT | Not in PRD | | PAY-005 |
| GET | `/users/me/notification-preferences` | JWT | Partial | Returns `milestoneNotify`, `supervisorMessageNotify`, `escrowInvoiceNotify`, `weeklyDigestNotify`, `notifyEmail`, `notifyPush`, `whatsappOptIn`. PRD: email, WhatsApp and push toggles only, and in-app cannot be disabled. No doer equivalent. | NT-006 |
| PUT | `/users/me/notification-preferences` | JWT | Partial | Upserts a client profile for **any** role (a doer calling it gets a `client_profiles` row). | NT-006 |

## 4. Notifications (`src/modules/notifications`)

| Method | Path | Auth | Status | Verified behaviour and gaps | Ticket |
|---|---|---|---|---|---|
| GET | `/notifications` | JWT | **Non-compliant** | Pagination, category filter and unread count work. If the user has zero notifications it **inserts 4 fabricated demo notifications** ("Arjun Mehta posted...", "Tax Invoice #INV-2026-081"). Nothing in the system dispatches real notifications except the work module's submission notice. | FND-008, NT-001 |
| PATCH | `/notifications/:id/read` | JWT | Complete | Ownership-checked. | None |
| PATCH | `/notifications/read-all` | JWT | Complete | | None |

## 5. Support tickets (`src/modules/tickets`)

| Method | Path | Auth | Status | Verified behaviour and gaps | Ticket |
|---|---|---|---|---|---|
| GET | `/tickets` | JWT | **Non-compliant** | If the user has zero tickets it **inserts a fabricated demo ticket**. | FND-008, SUP-001 |
| POST | `/tickets` | JWT | Partial | Free-text `issueType`, with no reference (`SUP-000123`), category enum, priority, owner, SLA or project-ownership check (`projectId` is unvalidated, so any id is accepted). Success copy promises "A supervisor lead will review" (internal role name). | SUP-001 |
| GET | `/tickets/:id` | JWT | Partial | Ownership-checked. No message thread or reply endpoint (Dolancer needs `ticket_messages`). | SUP-001 |

## 6. Work / submission (`src/modules/work`)

| Method | Path | Auth | Status | Verified behaviour and gaps | Ticket |
|---|---|---|---|---|---|
| GET | `/work/templates` | Public | Legacy / to retire | Hard-coded inspiration prompts **with budgets** (FR-MK-004: no prices displayed). | SUB-005 |
| GET | `/work/categories` | Public | **Non-compliant** | Returns 9 categories that do not match PRD §3.3, each with a **named supervisor card** (name, rating, avatar, response time). Breaks BR-003 (client sees "Coordinator" only) and FR-MK-003 (fabricated ratings). No question sets. | SUB-001, DM-002 |
| POST | `/work/attachments/upload` | JWT | **Non-compliant** | Writes to `uploads/projects`, which is served **publicly** by `app.useStaticAssets('/uploads')`. No MIME allowlist, no virus scan, and a 50MB limit (PRD: 25MB per file, 8 files, 100MB total). Requires auth, but PRD requires anonymous draft upload. | FND-004, SUB-003 |
| POST | `/work/requests` | JWT | Legacy / to retire | Creates a project with budget, phases, milestones, an auto-assigned supervisor at submission, and status `UNDER_REVIEW`. Contradicts the PRD (QQD quotes, supervisor assigned after payment). Attachment URLs are taken from the client unverified. No idempotency key. | SUB-004, SUB-005, DM-001 |
| POST | `/work/requests/quick` | Public | **Non-compliant** | Guest auto-registration with **password**, **no OTP**, **no age gate**, and no cross-surface phone check. Category defaults to "Website Development". | SUB-004, SUB-005 |
| GET | `/work/drafts` | JWT | Legacy / to retire | Drafts are stored as `projects` rows with `status=DRAFT`. PRD: anonymous server-side `drafts` table with a cookie token. | SUB-002 |
| GET | `/work/requests/:id` | JWT | **Non-compliant** | Returns the full supervisor row (email, phone) to the client. Returns **403** for non-owners (PRD: 404). QQD role is not in the staff list. No audience serialiser. | PRJ-003, FND-003 |
| PUT | `/work/drafts/:id` | JWT | Legacy / to retire | Draft editing and submission. Returns 403 for non-owners. | SUB-002 |
| DELETE | `/work/drafts/:id` | JWT | Legacy / to retire | Hard delete. | SUB-002 |

## 7. Chat and moderation (`src/modules/chat`)

| Method | Path | Auth | Status | Verified behaviour and gaps | Ticket |
|---|---|---|---|---|---|
| GET | `/projects/:id/chat` | JWT | Complete | Channel access, read-only flag, own label. Built on the shared access policy. | None |
| GET | `/projects/:id/messages` | JWT | Complete | Client channel. Cursor pages of 50, audience serialiser, held messages hidden from recipients. | None |
| POST | `/projects/:id/messages` | JWT | Partial | Send, rate limit (20/min), idempotency through `clientMessageId`, and screening. **Screening is disabled by default** (`CHAT_SCREENING_ENABLED=false`), so FR-CH-004/005/009/010 are not met in practice. | CH-001 |
| GET | `/projects/:id/internal-messages` | JWT | Complete | Internal channel (supervisor, QQD, doers). | None |
| POST | `/projects/:id/internal-messages` | JWT | Partial | As above (screening default off). | CH-001 |
| POST | `/projects/:id/chat/attachments` | JWT | Partial | Private storage, MIME allowlist and access checks. No virus scan (FR-SU-005, NFR-016). The 50MB limit does not match the 25MB PRD rule. | FND-004 |
| GET | `/projects/:id/chat/attachments/:attachmentId` | JWT | Partial | Streams the file after an access check. The PRD expects a signed URL that expires within 15 minutes, and scan status is not enforced. | FND-004 |
| GET | `/portal/messages/held` | SUPERVISOR, SUPPORT, QQD, ADMIN | Complete | Moderation queue. | None |
| POST | `/portal/messages/:id/moderate` | SUPERVISOR, SUPPORT, QQD, ADMIN | Complete | Approve or remove, audited. | None |
| WS | `/chat` namespace (`chat:join`, `chat:leave`, `chat:send`) | JWT handshake | Partial | Real-time messages. No project status events (FR-PR-011). No Redis adapter for multiple instances. | PRJ-011, CH-005 |

Chat logic that is complete and needs no new ticket: two channels per project, audience labels (Coordinator / [Discipline] Expert / Support / system), doer code for doer-to-doer, held-message invisibility, sender-specific held captions, fail-closed screening when enabled, audit on moderation, and retention of held and removed messages.

---

## 8. PRD §18 endpoints that do not exist

| PRD section | Method and path | Covered by |
|---|---|---|
| 18.1 | POST `/auth/logout-all` | AUTH-004 |
| 18.1 | GET `/session` | AUTH-004 |
| 18.2 | GET `/config/categories` | SUB-001 |
| 18.2 | POST `/drafts`, PATCH `/drafts/:id`, POST `/drafts/:id/attachments`, POST `/drafts/:id/submit` | SUB-002, SUB-003, SUB-004 |
| 18.3 | GET `/projects`, GET `/projects/:id` | PRJ-002, PRJ-003 |
| 18.3 | POST `/projects/:id/cancel` | PRJ-004 |
| 18.3 | POST `/projects/:id/payment-intent` | PAY-001 |
| 18.3 | POST `/projects/:id/approve` | PRJ-005 |
| 18.3 | POST `/projects/:id/revision` | PRJ-006 |
| 18.3 | POST `/projects/:id/flag` | PRJ-007 |
| 18.3 | POST `/projects/:id/rate` | PRJ-008 |
| 18.3 | GET `/projects/:id/viewer` | PRJ-010 |
| 18.3 | GET `/projects/:id/files/:fileId` | PRJ-009 |
| 18.3 | GET `/projects/:id/invoice` | PAY-003 |
| 18.3 | GET `/credits` | CR-001 |
| 18.3 | WS `/ws/projects/:id` (status events) | PRJ-011 |
| 18.4 | GET `/doer/offers`, POST `/doer/offers/:id/accept`, POST `/doer/offers/:id/decline` | DO-007 |
| 18.4 | GET `/doer/projects`, POST `/doer/projects/:id/start`, POST `/doer/projects/:id/submit` | DO-009 |
| 18.4 | GET `/doer/earnings` | DO-010 |
| 18.4 | POST `/doer/verification` | DO-005 |
| 18.4 | GET, PATCH `/doer/profile` | DO-001, DO-003 |
| 18.4 | GET `/doer/training` | DO-013 |
| 18.4 | GET `/doer/referrals` | DO-012 |
| 18.5 | GET `/portal/queues/:queue` | PRT-001 |
| 18.5 | POST `/portal/projects/:id/quote` | QT-001 |
| 18.5 | POST `/portal/projects/:id/assign-supervisor` | PRT-002 |
| 18.5 | POST `/portal/projects/:id/offer-doer` | PRT-004 |
| 18.5 | POST `/portal/projects/:id/working-link` | PRT-006 |
| 18.5 | POST `/portal/projects/:id/progress`, POST `/portal/projects/:id/snapshot` | PRT-007 |
| 18.5 | POST `/portal/projects/:id/deliver` | PRT-009 |
| 18.5 | POST `/portal/projects/:id/release-payout` | PRT-010 |
| 18.5 | POST `/portal/payouts/:id/execute` | PO-001 |
| 18.5 | POST `/portal/refunds/:id/execute` | RF-001 |
| 18.5 | GET, POST `/portal/doers` | PRT-003, PRT-014 |
| 18.5 | GET, POST `/portal/training` | PRT-016 |
| 18.5 | GET, POST `/portal/tickets` | SUP-003 |
| 18.5 | GET `/portal/rate-reference` | QT-002 |
| 18.6 | GET `/admin/overview` | AX-001 |
| 18.6 | GET `/admin/pnl` | AX-002 |
| 18.6 | GET `/admin/ledger` | AX-003 |
| 18.6 | POST `/admin/roles` | AX-004 |
| 18.6 | POST `/admin/ban` | AX-005 |
| 18.6 | GET, PUT `/admin/config` | AX-006 |
| 18.6 | GET `/admin/audit` | AX-007 |
| 18.6 | GET `/admin/exports/:type` | AX-008 |
| 18.6 | POST `/webhooks/razorpay` | PAY-002 |
| 18.6 | POST `/webhooks/razorpayx` | PO-002 |

Path convention: the PRD writes paths as `/api/...`. The backend uses the `api/v1` prefix. Tickets use the backend convention (`/api/v1/...`), so PRD `/api/projects` becomes `/api/v1/projects`.

## 9. Frontend calls with no backend endpoint

### AssignX (`D:\asignX frontend apps\assign-X\src`)

Every AssignX call to the backend resolves to an existing endpoint. Most screens, however, never call the backend: they read mock data from `src/data/mockData.ts` through `src/context/AppContext.tsx` (projects list, project detail tabs, milestones, deliverables, messages, payments and invoices, calendar). These screens need the new endpoints in PRJ-002, PRJ-003, PRJ-009, PRJ-010, PAY-003 and CH-004 before they can be wired up.

### Dolancer (`D:\asignX frontend apps\Dolancer\src`)

Dolancer was built against a **separate Supabase backend** (views, RPCs and edge functions from another `assign-x` monorepo; see `Dolancer/docs/BACKEND-HANDOFF.md`). **None** of its data calls hit this NestJS backend. Every Supabase call it makes needs a NestJS equivalent:

| Dolancer call (file) | Supabase object | NestJS ticket |
|---|---|---|
| `features/auth/api.ts` `sendEmailOtp`, `verifyEmailOtp` | `auth.signInWithOtp/verifyOtp` | AUTH-001, AUTH-002 |
| `features/auth/api.ts` `signInWithGoogle` | Supabase OAuth | AUTH-006 |
| `features/auth/api.ts` `fetchMyCountry`, `setMyCountry`, `updateProfileBasics` | `my_country`, `set_my_country`, `profiles` | DO-001 |
| `features/auth/api.ts` MFA enroll/verify/unenroll/list | `auth.mfa.*` | AUTH-005 (decision) |
| `features/dashboard/api.ts` `fetchProfile`, `setAvailability` | `profiles` | DO-001, DO-003 |
| `features/dashboard/api.ts` `fetchGateState` | `doer_applications`, `kyc`, `doer_skills`, `lessons`, `lesson_progress` | DO-004 |
| `features/dashboard/api.ts` `fetchPoolPreview`, `features/pool/api.ts` `fetchPool` | `doer_pool` view | DO-007, DO-008 |
| `features/pool/api.ts` `claimProject` | `claim_project_as_doer` RPC | DO-007 |
| `features/work/api.ts` `fetchProjects`, `fetchProject` | `projects_doer` view | DO-009 |
| `features/work/api.ts` `startWork`, `submitForReview`, `setProgress` | `start_work`, `submit_for_review`, `set_project_progress` | DO-009 |
| `features/work/api.ts` `setWorkingDoc` | `set_working_doc` | PRT-006 (PRD conflict: supervisor sets the link) |
| `features/verification/api.ts` `fetchKycStatus`, `submitKyc` | `kyc`, `submit_kyc`, storage bucket | DO-005 |
| `features/verification/api.ts` `setPayoutMethod`, `features/payouts/api.ts` (all) | `set-payout-method`, `check-payout-account`, `send-payout-code`, `payout_methods_doer`, `payouts_doer`, `set_primary_payout_method` | DO-006, DO-010 |
| `features/earnings/api.ts` | `doer_earnings_summary`, `ledger_doer` | DO-010 |
| `features/profile/ProfilePage.tsx` `fetchRating` | `my_rating_summary` | DO-011 |
| `features/profile/ProfilePage.tsx` `submitApplication` | `doer_applications` | Not in PRD (see gap analysis C-11) |
| `features/skills/api.ts` | `skills`, `doer_skills` | DO-001 |
| `features/training/api.ts` | `lessons`, `lesson_progress`, `lesson_questions_public`, `grade_lesson` | DO-013 |
| `features/referrals/ReferPage.tsx` | `ensure_invite_code`, `referrals` | DO-012 |
| `features/tickets/api.ts` | `tickets`, `ticket_messages` | SUP-001 |
| `features/marketing/ContactForm.tsx` | `tickets` | SUP-002 |
| `features/chat/api.ts` | `threads`, `messages`, `attachments`, storage | Existing chat endpoints plus CH-004 (inbox). Frontend must switch to `/projects/:id/internal-messages`. |
| `features/notifications/api.ts` | `notifications` (`template_type`, `deep_link`, `read_at`) | NT-001 |
