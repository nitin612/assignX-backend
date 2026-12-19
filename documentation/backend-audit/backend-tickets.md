# Backend Development Tickets

**Audit date:** 2026-12-01. **Backend:** `D:\assignX`. **PRD:** AssignExperts Platform PRD v1.0.
**Frontend roots:** `AX:` = `D:\asignX frontend apps\assign-X\src\`, `DL:` = `D:\asignX frontend apps\Dolancer\src\`. Portal and AdminX have no frontend; contracts for them are proposals from the PRD.

Each ticket is self-contained and ready to paste into GitHub Issues or Jira. Tickets cover only pending work. Where a feature is partly built, the ticket names what exists and scopes only the remainder.

## Conventions used in every ticket

- **Base path:** `/api/v1` (backend `API_PREFIX`). PRD paths `/api/x` map to `/api/v1/x`.
- **Auth:** "Session" means an authenticated user. Until AUTH-003 lands this is the bearer JWT validated by `JwtAuthGuard`; after AUTH-003 it is an HTTP-only cookie. "Public" means no session.
- **Ownership:** a resource the caller does not own or cannot see returns **404** with the same body as a missing id (PRD §18.7, NFR-013). Authenticated callers without the required role get **403** with a generic message.
- **Error body** (existing `src/common/filters/global-exception.filter.ts`, extended by FND-012):
  ```json
  { "success": false, "statusCode": 422, "error": "Unprocessable Entity", "message": "This project can no longer be cancelled", "path": "/api/v1/projects/…/cancel", "timestamp": "2026-12-01T10:00:00.000Z", "requestId": "…", "fieldErrors": { "description": ["Must be at least 30 characters"] } }
  ```
  Status codes follow PRD §18.7: 400 validation, 401 no session, 403 role, 404 not found or not owned, 409 state conflict (for example paying a paid project), 422 invalid transition, 429 rate limited (with `retryAfter`), 500 generic.
- **Money:** integer minor units plus an ISO 4217 code (`{ "amountMinor": 450000, "currency": "INR" }`). Doer amounts are always INR paise. No floats anywhere (BR-029).
- **Time:** ISO 8601 UTC strings. The frontend localises (BR-032).
- **Audit:** "Audit: X" means write an `audit_logs` row through the FND-005 service with actor, role, action, target, before and after, and IP.
- **Serialisers:** "client view", "doer view" and "staff view" mean the FND-003 audience serialisers. INTERNAL fields never appear in client or doer views.
- **Status field values** used below: `Not Started`, `Partially Implemented`, `Needs Verification`, `Needs Product Decision`.

---

## Ticket index (113 tickets)

Critical 49 · High 40 · Medium 21 · Low 3. Status: Not Started 76 · Partially Implemented 30 · Needs Verification 5 · Needs Product Decision 2.

| # | ID | Title | Module | Priority | Status | Depends on |
|---|---|---|---|---|---|---|
| 1 | FND-001 | Block privileged-role self-registration on `/auth/register` | Foundation / Auth | Critical | Partially Implemented | None. **Do first.** |
| 2 | FND-002 | Server-side permission policy layer and permission-matrix test suite | Foundation / Security | Critical | Partially Implemented | FND-001, DM-001, DM-002 |
| 3 | FND-003 | Audience serialisers and internal-field leak test | Foundation / Security | Critical | Partially Implemented | DM-001, DM-002 |
| 4 | FND-004 | Private file storage, signed URLs and malware scanning | Foundation / Files | Critical | Partially Implemented | FND-010 (scan queue). Scanner provider is **Needs Verification**. |
| 5 | FND-005 | Append-only audit log service | Foundation / Audit | High (P0 requirement) | Partially Implemented | None |
| 6 | FND-006 | Business configuration service | Foundation / Config | High | Not Started | FND-005 |
| 7 | FND-007 | Rate limiting for auth, messages, uploads and support | Foundation / Security | High | Partially Implemented | None (Redis recommended if multi-instance; see CH-005) |
| 8 | FND-008 | Remove fabricated and demo data from runtime responses | Foundation / Data hygiene | High | Not Started | None |
| 9 | FND-009 | Security configuration hardening | Foundation / Security | High | Partially Implemented | None |
| 10 | FND-010 | Background job scheduler and idempotent job runner | Foundation / Infrastructure | High | Not Started | None |
| 11 | FND-011 | Money and currency primitives | Foundation / Money | High | Not Started | FND-006 |
| 12 | FND-012 | Field-level validation error contract | Foundation / API conventions | Medium | Partially Implemented | None |
| 13 | AUTH-001 | Deliver email OTP through Resend and harden OTP issuance | Auth | Critical | Partially Implemented | NT-002 (Resend client), FND-007 |
| 14 | AUTH-002 | Surface-scoped OTP sign-in and account creation (client, doer, internal) | Auth | Critical | Partially Implemented | AUTH-001, FND-001, FND-003 |
| 15 | AUTH-003 | Session security: HTTP-only cookies and hashed, rotating refresh tokens | Auth | High | Partially Implemented | AUTH-002 |
| 16 | AUTH-004 | `GET /auth/session`, `POST /auth/logout-all` and login history | Auth | High | Partially Implemented | AUTH-003 |
| 17 | AUTH-005 | Fix 2FA challenge bypass and secret leakage | Auth | Critical (security) | Partially Implemented | AUTH-003 |
| 18 | AUTH-006 | Social login: verify provider tokens or disable | Auth | Critical (security) | Needs Product Decision | AUTH-002, AUTH-003 |
| 19 | DM-001 | Realign the Project model and lifecycle to PRD §17.4 | Data model / Projects | Critical (blocks nearly every project ticket) | Partially Implemented | FND-011 |
| 20 | DM-002 | Supervisors are users: replace the public `supervisors` profile table | Data model / Staff | Critical | Partially Implemented | DM-001 |
| 21 | SUB-001 | Category and question-set configuration API | Submission | Critical | Partially Implemented | FND-006 |
| 22 | SUB-002 | Anonymous server-side drafts | Submission | Critical | Partially Implemented | SUB-001, FND-010, FND-012 |
| 23 | SUB-003 | Draft attachments | Submission | Critical | Partially Implemented | SUB-002, FND-004 |
| 24 | SUB-004 | Draft submission: account details, OTP verification and project creation | Submission | Critical | Partially Implemented | SUB-001, SUB-002, SUB-003, AUTH-001, AUTH-002, PRJ-001, NT-001, CH-002 |
| 25 | SUB-005 | Retire legacy `/work/*` endpoints and milestone, phase and budget data | Submission | High | Not Started | SUB-001 to SUB-004, PRJ-002, PRJ-003, plus the AssignX frontend migration |
| 26 | PRJ-001 | Project state machine and transition service | Projects | Critical | Needs Verification | DM-001, FND-005 |
| 27 | PRJ-002 | Client project list and dashboard attention band | Projects (client) | Critical | Not Started | DM-001, PRJ-001, FND-002, FND-003 |
| 28 | PRJ-003 | Client project detail | Projects (client) | Critical | Partially Implemented | DM-001, PRJ-001, FND-002, FND-003 |
| 29 | PRJ-004 | Client cancellation before payment | Projects (client) | Critical | Not Started | PRJ-001, CH-002, NT-001 |
| 30 | PRJ-005 | Delivery approval | Projects (client) | Critical | Not Started | PRJ-001, PRJ-009, PO-001, PO-004, CR-002, DO-011, DO-012, NT-001 |
| 31 | PRJ-006 | Revision requests and paid change requests | Projects (client) | Critical (P0) | Not Started | PRJ-001, FND-004, QT-001, PAY-001, NT-001, CH-002 |
| 32 | PRJ-007 | Client flags and escalation | Projects (client) | High (P1) | Not Started | PRJ-001, SUP-001, NT-001, CH-002, PRT-012 |
| 33 | PRJ-008 | Ratings (coordinator and each expert) | Projects (client) | High | Not Started | PRJ-005, DO-011 |
| 34 | PRJ-009 | Project files: brief and deliverable downloads with approval gating | Projects (client) | Critical | Not Started | FND-004, PRJ-003 |
| 35 | PRJ-010 | Live progress for clients: progress, snapshots and the in-app viewer | Projects (client) | High | Needs Verification | PRT-006, PRT-007, FND-003 |
| 36 | PRJ-011 | Real-time project status events | Projects / Real-time | Medium (P1) | Partially Implemented | PRJ-001 (outbox), CH-005 (multi-instance) |
| 37 | PRJ-012 | Re-quote request after quote expiry | Projects (client) | High | Not Started | QT-001, QT-003, PRJ-001 |
| 38 | QT-001 | Set and update a quote (QQD) | Quoting / Portal QQD | Critical | Not Started | DM-001, PRJ-001, FND-002, FND-005, FND-011, NT-001, CH-002 |
| 39 | QT-002 | Rate reference (advisory) | Quoting | Medium (P1) | Not Started | FND-006, AX-006 |
| 40 | QT-003 | Quote expiry: reminder, expiry and auto-cancel jobs | Quoting / Jobs | High | Not Started | FND-010, QT-001, PRJ-001, NT-001 |
| 41 | PAY-001 | Create a payment order (Razorpay) with credit redemption | Payments | Critical | Not Started | QT-001, FND-011, CR-001, DM-001 |
| 42 | PAY-002 | Razorpay payment webhook | Payments | Critical | Not Started | PAY-001, PAY-003, PRJ-001, FND-005, FND-010, NT-001, CR-002 |
| 43 | PAY-003 | GST and export invoicing with credit notes | Payments / Invoicing | Critical | Needs Verification | PAY-002, FND-004 |
| 44 | PAY-004 | Client-reported payment success, status polling and ops alert | Payments | High | Not Started | PAY-001, PAY-002, OPS-002 |
| 45 | PAY-005 | Decide and remediate client saved payment methods endpoints | Payments / Account | Medium | Needs Product Decision | None |
| 46 | PRT-001 | Portal session and role-scoped queues | Portal | Critical | Partially Implemented | FND-002, DM-001, DM-002, PRJ-001 |
| 47 | PRT-002 | Assign a supervisor (QQD) | Portal / QQD | Critical | Not Started | PRJ-001, DM-002, PRT-001, NT-001 |
| 48 | PRT-003 | Doer directory and search (supervisor sourcing) | Portal / Supervisor | Critical | Not Started | DO-001, DO-003, DO-011 |
| 49 | PRT-004 | Offer work to doers (direct offers, multi-doer parts, raise, open pool, self-assign) | Portal / Supervisor | Critical | Not Started | PRT-003, PRT-005, DO-005 (verified state), FND-006, NT-001 |
| 50 | PRT-005 | Brief redaction for doers | Portal / Supervisor | Critical | Not Started | DM-001, FND-004 |
| 51 | PRT-006 | Working link and anonymous workspace identities | Portal / Supervisor | Critical | Needs Verification | DO-007, FND-003 |
| 52 | PRT-007 | Supervisor progress updates and snapshots | Portal / Supervisor | High | Not Started | PRJ-003, FND-004, NT-001, OPS-001 |
| 53 | PRT-008 | QC checklist, bounce back and quality reports | Portal / Supervisor | Critical | Not Started | FND-006 (checklist config), DO-009, PRJ-001 |
| 54 | PRT-009 | Upload deliverables and mark delivered | Portal / Supervisor | Critical | Not Started | PRT-008, FND-004, PRJ-001, NT-001 |
| 55 | PRT-010 | Silent payout release after 14 days of client silence | Portal / Supervisor | High | Not Started | PRT-009, PO-001, PO-004 |
| 56 | PRT-011 | Supervisor rating of doers | Portal / Supervisor | Medium | Not Started | PRJ-008 (ratings table), DO-011 |
| 57 | PRT-012 | Flag handling, written plan and silent doer reassignment | Portal / Supervisor | High | Not Started | PRJ-007, PRT-004, CH-002 |
| 58 | PRT-013 | Project-specific required training | Portal / Supervisor | Medium | Not Started | PRT-016, DO-013, PRT-004 |
| 59 | PRT-014 | Doer verification review, identity confirmation and PAN hashing | Portal / QQD and Supervisor | Critical | Not Started | DO-005, DO-006, FND-004, FND-005, FND-010, AX-005 (blacklist) |
| 60 | PRT-015 | Internal staff management (supervisor and support appointment, verification and people directory) | Portal / QQD | High | Not Started | FND-001, AX-004, AUTH-002 (portal surface) |
| 61 | PRT-016 | Training module management (QQD) | Portal / QQD | Medium (P1) | Not Started | FND-004 |
| 62 | PRT-017 | Supervisor performance view | Portal / Supervisor | Low | Not Started | PRJ-008, PRJ-007, PRT-009 |
| 63 | DO-001 | Doer onboarding profile (fields, sub-categories, experience, country and terms) | Dolancer / Onboarding | Critical | Partially Implemented | AUTH-002 (signup creates the user and `doer_profiles`), SUB-001 (taxonomy) |
| 64 | DO-002 | Doer portfolio items | Dolancer / Onboarding | High | Not Started | DO-001, FND-004 |
| 65 | DO-003 | Availability and concurrency auto-busy | Dolancer | Critical | Not Started | DO-001, DO-007 |
| 66 | DO-004 | Readiness checklist (non-blocking) | Dolancer | High | Not Started | DO-001, DO-002, DO-005, DO-006 |
| 67 | DO-005 | Verification submission (PAN, photo ID) | Dolancer / Verification | Critical | Not Started | FND-004, DO-006, PRT-014 |
| 68 | DO-006 | Payout methods (UPI and bank) with verification, OTP change and 24h hold | Dolancer / Payouts | Critical | Not Started | PO-002 (RazorpayX client), AUTH-001 (code delivery), FND-007 |
| 69 | DO-007 | Project offers: list, accept and decline (with cap, verification and terms reconfirmation) | Dolancer / Offers | Critical | Not Started | PRT-004, PRT-005, DO-003, DO-005, FND-003 |
| 70 | DO-008 | Open pool listings and claims (fallback) | Dolancer / Offers | Medium (P1) | Not Started | PRT-004, DO-007 |
| 71 | DO-009 | Doer projects and lifecycle (list, detail, start, stage note, submit) | Dolancer / Work | Critical | Not Started | DO-007, PRT-006, PRT-008, PRT-013, PRJ-001 |
| 72 | DO-010 | Earnings: balances, payout history, statements and TDS certificates | Dolancer / Earnings | Critical | Not Started | PO-001, PO-002, PO-004 |
| 73 | DO-011 | Levels, ratings and progression | Dolancer / Levels | High | Not Started | PRJ-008, PRT-011, FND-006 |
| 74 | DO-012 | Doer referrals (code, invitees, bonus and fraud controls) | Dolancer / Referrals | Medium (P1) | Not Started | AUTH-002 (`referralCode` at signup), PRJ-005, PO-004 |
| 75 | DO-013 | Doer training (browse, complete, assessments) | Dolancer / Training | Medium | Not Started | PRT-016, PRT-013 |
| 76 | PO-001 | Disbursement queue and payout execution with cumulative-FY TDS (QQD) | Payouts | Critical | Not Started | PRJ-005, PRT-010, DO-006, PRT-014, FND-005, FND-011, PO-002, PO-004 |
| 77 | PO-002 | RazorpayX webhook, failure retry and UPI-to-bank reroute | Payouts | Critical | Not Started | PO-001, FND-010 |
| 78 | PO-003 | Chargeback reserve (10% of margin, 90 days) | Payouts / Ledger | Medium (P1) | Not Started | PO-001, FND-010, RF-003 |
| 79 | PO-004 | Doer earnings ledger and balance transitions | Payouts / Ledger | Critical | Not Started | PRT-009, PRJ-005, PRT-010, PO-001, RF-002 |
| 80 | RF-001 | Refund request, Support recommendation and QQD execution | Refunds | Critical | Not Started | SUP-001, SUP-003, PAY-002, PAY-003, RF-002, PO-004, CR-001 |
| 81 | RF-002 | Liability determination and doer payout outcome | Refunds | High | Not Started | RF-001, PO-001, PO-004 |
| 82 | RF-003 | Chargeback handling and evidence pack | Refunds | Medium | Not Started | PAY-002, PO-003 |
| 83 | SUP-001 | Ticket model rework and requester endpoints (client and doer) with message threads | Support | High | Partially Implemented | FND-008, NT-001, FND-007 |
| 84 | SUP-002 | Public contact form (AssignX and Dolancer) | Support | High (contact page is P0) | Not Started | SUP-001, FND-004, FND-007 |
| 85 | SUP-003 | Portal ticket management, internal notes, SLA and Support in the client thread | Support / Portal | High | Not Started | SUP-001, PRT-001, FND-002, chat module |
| 86 | CR-001 | Client credits balance, referral code and ledger | Credits | High | Partially Implemented | FND-011 |
| 87 | CR-002 | Client referral attribution, credit issuance and fraud controls | Credits | High | Not Started | SUB-004, PRJ-005, PAY-001, CR-001, AX-006 |
| 88 | NT-001 | Notification engine and in-app API aligned to both frontends | Notifications | Critical | Partially Implemented | PRJ-001 (outbox), NT-002, NT-003, NT-004, NT-006 |
| 89 | NT-002 | Email delivery through Resend | Notifications | Critical | Not Started | NT-001, PAY-003 |
| 90 | NT-003 | WhatsApp Business notifications (template-only) with email fallback | Notifications | High | Not Started | NT-001, NT-006 |
| 91 | NT-004 | Web push notifications | Notifications | Medium | Not Started | NT-001, NT-006 |
| 92 | NT-005 | Chat notification batching, unread-30-minute email and quiet hours | Notifications | Medium | Not Started | NT-001, CH-004 (read state), FND-010 |
| 93 | NT-006 | Notification preferences for clients and doers aligned to the PRD | Notifications | High | Partially Implemented | NT-001 |
| 94 | CH-001 | Make AI screening mandatory in production and add a screening evaluation suite | Chat | Critical | Implemented | OPS-002 |
| 95 | CH-002 | Wire lifecycle system messages | Chat | High | Implemented (task submission wired; other events wait for their modules) | PRJ-001 (outbox) |
| 96 | CH-003 | Moderation SLA alerting and held-queue metrics | Chat | Medium | Implemented | FND-010, OPS-002 |
| 97 | CH-004 | Conversation inbox and unread state (both surfaces) | Chat | Medium | Implemented (backend) | Existing chat module |
| 98 | CH-005 | Socket.IO horizontal scaling (Redis adapter) | Chat / Real-time | Low | Not Started | Redis (shared with FND-007 and FND-010) |
| 98a | CH-006 | Chat seed data and e2e harness | Chat / Testing | High | Implemented | None |
| 98b | CH-007 | Posting rules per role and project stage, with blockedReason | Chat | Critical | Implemented | None |
| 98c | CH-008 | Socket handlers wait for authentication; expire sessions mid-socket | Chat / Real-time | High | Implemented | None |
| 98d | CH-010 | Batched in-app chat notifications (email deferred to NT-005) | Chat / Notifications | Medium | Implemented | CH-004 |
| 98e | CH-011 | Chat API and socket contract (`docs/chat-api-contract.md`) | Chat / Docs | Medium | Implemented | CH-001 to CH-010 |
| 99 | ACC-001 | Client profile settings aligned to the PRD | Account | Medium | Partially Implemented | FND-008, AUTH-002 |
| 100 | ACC-002 | Client account deletion | Account | High | Not Started | FND-010, AUTH-004 |
| 101 | AX-001 | Operational overview | AdminX | High | Not Started | PRT-001, OPS-001 |
| 102 | AX-002 | Profit and loss with breakdowns | AdminX | Medium (P1) | Not Started | PAY-002, PO-001, RF-001, RF-003, CR-001, PO-003 |
| 103 | AX-003 | Project ledger (full lifecycle and money trail) | AdminX | High (P0) | Not Started | PRJ-001, PAY-002, PO-001, RF-001 |
| 104 | AX-004 | Role appointment and revocation (founder only for QQD and Admin) | AdminX | Critical (P0) | Not Started | FND-001, FND-005, AUTH-002 (portal surface) |
| 105 | AX-005 | Bans, removals and blacklist | AdminX | High | Not Started | PO-001, PO-004, PRT-004, PRT-014, RF-001 |
| 106 | AX-006 | Business configuration administration | AdminX | High (P0) | Not Started | FND-006, FND-005 |
| 107 | AX-007 | Audit log viewer | AdminX | High | Not Started | FND-005 |
| 108 | AX-008 | Financial exports (ledger, TDS, GST, reconciliation) | AdminX | Medium (P1) | Not Started | PAY-003, PO-001, AX-003 |
| 109 | AX-009 | People directory (all clients, doers and staff) | AdminX | Medium | Not Started | FND-003 |
| 110 | AX-010 | AdminX analytics (funnel, acquisition, conversion, retention) | AdminX | Low | Needs Verification | PRJ-001, SUB-004 |
| 111 | OPS-001 | Stalled-project and queue-SLA monitor | Operations | High | Not Started | FND-010, PRT-001 (queue definitions), NT-001 |
| 112 | OPS-002 | Operational alerting and service metrics | Operations | High | Not Started | FND-010, CH-001, FND-003, PAY-002, FND-004 |
| 113 | OPS-003 | Data retention and deletion jobs | Operations / Compliance | Medium | Not Started | FND-010, FND-004 |

---

# Module: Foundation and Security (FND)

## FND-001 · Block privileged-role self-registration on `/auth/register`

| Field | Value |
|---|---|
| Module | Foundation / Auth |
| Priority | **Critical** |
| Status | Partially Implemented (security defect) |
| PRD reference | §4.1 role hierarchy, FR-AX-003, FR-SV-014, BR-008 |
| Frontend | AX `services/authService.ts` (`register` sends `role: payload.role \|\| 'CLIENT'`) |
| Dependencies | None. **Do first.** |

**Description.** `RegisterDto.role` (`src/modules/auth/dto/register.dto.ts`) accepts any `Role` and `AuthService.register` (`auth.service.ts:40`) persists it. A public caller can create a `FOUNDER`, `ADMIN`, `QQD`, `SUPERVISOR` or `SUPPORT` account and obtain full privileges (`RolesGuard` treats FOUNDER as root).

**Existing implementation.** Public `POST /api/v1/auth/register` with an optional `role`.
**Missing work.** Remove role selection from every public signup path. Internal roles are created only through AX-004 (founder) and PRT-015 (QQD).

**API change.** `POST /api/v1/auth/register` (public; until AUTH-002 decides its fate).
- Remove `role` from `RegisterDto`. Any request containing `role` returns 400 (`forbidNonWhitelisted` already does this once the property is removed).
- The role is derived from the surface: AssignX gives CLIENT, Dolancer gives DOER (AUTH-002 adds a `surface` field). Until AUTH-002 ships, hard-code CLIENT.

**Business logic.**
1. Strip `role` from the DTO and the service. Set `role = Role.CLIENT`.
2. Data fix migration: list users whose role is not CLIENT or DOER and who were created by `USER_REGISTERED` audit events with `actorId = targetId` (self-registration). Report them to the founder for manual review. Do **not** auto-demote in the migration; produce a report script `prisma/scripts/report-self-registered-staff.ts`.

**Validations and edge cases.** A request body with `role:"CLIENT"` must also fail with 400, so no caller relies on the field.

**Acceptance criteria.**
- POST `/auth/register` with `role:"FOUNDER"` returns 400 and creates no user.
- POST without `role` creates a CLIENT.
- The AX frontend register call is updated to drop `role` (frontend task noted).

**Testing.** Unit: DTO rejects `role`. E2E: attempts for each privileged role are rejected. Regression: existing registration test still passes.

---

## FND-002 · Server-side permission policy layer and permission-matrix test suite

| Field | Value |
|---|---|
| Module | Foundation / Security |
| Priority | **Critical** |
| Status | Partially Implemented (chat has a policy layer; nothing else does) |
| PRD reference | §4.2 permission matrix and DEV note, NFR-012, NFR-013, NFR-024, AC-14, AC-16, AC-31 |
| Frontend | None directly (all surfaces) |
| Dependencies | FND-001, DM-001, DM-002 |

**Description.** The PRD requires every endpoint to declare its required role and resource ownership, enforced server-side, with a test suite that asserts every cell of the §4.2 matrix. Today guards are applied per controller, `RolesGuard` is opt-in, and ownership is re-implemented ad hoc. For example, `WorkService.getWorkRequest` returns 403, lets any SUPERVISOR read any project and leaves out QQD.

**Existing implementation.** `JwtAuthGuard`, `RolesGuard` with `@Roles()`, `@Public()`, and the chat-only `ChatAccessService` (`src/modules/chat/chat-access.service.ts`), which is the model to generalise.

**Missing work.**
1. Register `JwtAuthGuard` and `RolesGuard` as global `APP_GUARD`s. Endpoints opt out with `@Public()`. Today, any controller that forgets `@UseGuards` is open.
2. Create `src/common/policy/` with a `ProjectAccessService.resolve(projectIdOrCode, user)` that returns `{ project, audience: 'client'|'doer'|'staff', capabilities: Set<Capability> }` and throws `NotFoundException` when the caller has no relationship to the project. Scoping rules:
   - CLIENT: `project.clientId === user.id`.
   - DOER: has a `project_doers` row in status `OFFERED`, `ACCEPTED` or `COMPLETED` (an offer gives brief-only access; see DO-007).
   - SUPERVISOR: `project.supervisorId === user.id` (after DM-002).
   - QQD: all projects.
   - SUPPORT: read all projects (FR-SV-011), with no money capabilities.
   - ADMIN and FOUNDER: read all.
3. Define a `Capability` enum mirroring §4.2: `SUBMIT_TASK, SET_QUOTE, ASSIGN_SUPERVISOR, ASSIGN_DOER, SET_DOER_PAYOUT, VIEW_MARGIN, CHAT_CLIENT, CLEAR_HELD, MARK_DELIVERED, APPROVE_DELIVERY, EXECUTE_PAYOUT, EXECUTE_REFUND, VERIFY_DOER, VERIFY_SUPERVISOR, CREATE_TRAINING, HANDLE_COMPLAINTS, BAN_USER, VIEW_PNL (partial for QQD), APPOINT_QQD, EDIT_RATE_REFERENCE`. Add a decorator `@RequireCapability(cap)` and a `CapabilityGuard`.
4. Refactor `ChatAccessService` to delegate project scoping to `ProjectAccessService`, keeping its channel logic.
5. Add a `test/permissions/permission-matrix.e2e-spec.ts` that, for each of the 20 capability rows times 6 roles, calls the representative endpoint and asserts allow or deny (403, or 404 for ownership).

**AuthN/AuthZ.** This ticket is the authorisation layer itself.

**Business logic notes.**
- A matrix "Own only" cell (Doer, view doer cut) becomes a doer-scoped endpoint returning only the caller's own payout.
- "Partial" P&L for QQD means QQD can view per-project margin but not salaries or company-level P&L (AX-002 returns 403 for QQD on `/admin/pnl`, and per-project margin is visible in `/portal/ledger`).
- The FOUNDER bypass in `RolesGuard` stays, but capability checks must treat FOUNDER as ADMIN plus `APPOINT_QQD` and `APPOINT_ADMIN`.

**Database changes.** None.

**Validations and edge cases.**
- Non-UUID ids that are not valid project codes return 404, not 400 or 500.
- A suspended user mid-session is already blocked by `JwtAuthGuard`. Keep that.
- A REMOVED doer loses all project access immediately.

**Acceptance criteria.**
- All controllers are guarded by default. A grep test asserts that no controller method lacks either `@Public()` or global guard coverage.
- A client requesting another client's project returns a 404 body identical to a random UUID (AC-14).
- A supervisor executing a payout gets 403 (AC-16).
- The permission-matrix suite covers every cell and runs in CI (AC-31).

**Testing.** Unit tests for `ProjectAccessService` per role. The e2e matrix suite. A snapshot test that the 404 bodies are identical.

---

## FND-003 · Audience serialisers and internal-field leak test

| Field | Value |
|---|---|
| Module | Foundation / Security |
| Priority | **Critical** |
| Status | Partially Implemented (chat serialiser exists: `src/modules/chat/chat.serializer.ts`) |
| PRD reference | §17 DEV note, BR-001/002/004/020, FR-PR-006/010, FR-DO-011, NFR-023, AC-02 |
| Frontend | AX `services/workService.ts` (`mapBackendProjectToFrontend` currently reads `supervisor.email/phone`); DL `features/work/api.ts` (`PROJECT_COLUMNS`) |
| Dependencies | DM-001, DM-002 |

**Description.** Every client-facing and doer-facing response must exclude INTERNAL fields at the serialiser layer, and an automated test must prove it. Today services return raw Prisma objects (for example `getWorkRequest` includes `supervisor` with email and phone).

**Missing work.**
1. Create `src/common/serializers/` with pure functions `toClientProject`, `toDoerProject`, `toStaffProject`, `toClientUser`, `toDoerSelf`, `toClientAttachment`, `toDoerAttachment`, `toClientInvoice`, `toDoerPayout`. Each uses an **allowlist** (copy named fields), never a blocklist (`delete x.field`).
2. INTERNAL fields (never in client or doer views): `expectedDoerCostInr`, `marginInr`, `qqdId`, `supervisorId`, `workingLink` (project and project_doer), `doerId`, `senderId` of expert messages, `payoutAmountInr` (client view), `quoteAmount` and `quoteAmountInr` and `clientId` (doer view), `payoutDetailsEncrypted`, `panHash`, `screeningNote`, `storageKey`, and any client PII in the doer view (name, email, phone, company, GSTIN).
3. A global interceptor `LeakGuardInterceptor` runs in non-production and in CI. For any route tagged `@Audience('client'|'doer')` it deep-scans the response JSON for forbidden keys and for known staff-email or doer-name values, and throws 500 plus raises a Critical alert (PRD §21.5 "Internal-only field detected").
4. Test `test/security/internal-field-leak.e2e-spec.ts`: seeds a fully populated project (quote, doer, supervisor, working link, margin), then calls every client and doer endpoint (list from the route registry filtered by `@Audience`) and asserts that no forbidden key appears at any depth.

**API.** No new endpoints. All client and doer endpoints adopt these serialisers.

**Business logic.** The client sees `coordinator: { label: "Coordinator" }` and `experts: [{ label: "Design Expert" }]`. The doer sees `supervisor: { firstName: "Priya" }` (first name only, PRD §10.5) and `client: { label: "Client" }` (Needs Verification: PRD does not specify the doer-facing client label; Dolancer uses "Client").

**Acceptance criteria.** AC-02 passes. Adding a new INTERNAL column without updating the allowlist cannot leak it, because the allowlist is explicit and the leak test runs. Production builds skip the deep scan (performance) but keep the serialisers.

**Testing.** Unit snapshot per serialiser. The e2e leak suite. Mutation test: temporarily add `workingLink` to `toClientProject` and the suite must fail.

---

## FND-004 · Private file storage, signed URLs and malware scanning

| Field | Value |
|---|---|
| Module | Foundation / Files |
| Priority | **Critical** |
| Status | Partially Implemented (chat uses private `storage/`; briefs are public) |
| PRD reference | FR-SU-004/005/006, §13.6 attachments, §17.7, NFR-014/015/016, §21.5 scan backlog alert |
| Frontend | AX `pages/create-work/CreateWorkFlow.tsx:246` (`uploadAttachment`), `services/workService.ts`; DL `features/chat/api.ts` (`signedUrlFor`), `features/verification/api.ts` |
| Dependencies | FND-010 (scan queue). Scanner provider is **Needs Verification**. |

**Description.** `main.ts` serves `uploads/` publicly (`useStaticAssets`) and `WorkService.handleFileUpload` writes client briefs there. No file is scanned. Chat attachments are private but streamed directly rather than through a signed URL.

**Missing work.**
1. Introduce a `StorageService` abstraction (`put`, `getSignedUrl(key, ttl<=900s, userId)`, `delete`) backed by private object storage (S3-compatible; the local driver keeps `storage/` for dev). Keys are random UUIDs with no user id or filename (DL verification api comment documents the same reasoning).
2. Remove `app.useStaticAssets('uploads')`. Migrate existing `uploads/projects/*` files to private storage, and set `ProjectAttachment.storageKey`. `fileUrl` becomes deprecated.
3. Add `scanStatus` (`PENDING|CLEAN|INFECTED`), `mimeType`, `sizeBytes`, `draftId`, `clientVisible` and `sha256` to attachments (see DM-001 for the table rename).
4. Scan pipeline: on upload, persist with `PENDING` and enqueue a scan job (FND-010). The scanner (ClamAV sidecar or vendor; **Needs Verification**) sets `CLEAN` or `INFECTED`. Infected files are deleted from storage, the row keeps metadata for audit, and the uploader sees `status: "rejected"`.
5. Download endpoints never stream `PENDING` or `INFECTED` files. They return `{ url, expiresAt }` signed for at most 15 minutes, bound to the requesting user (the signed URL embeds the user id or a one-time token checked by a `/files/signed/:token` handler when using the local driver).
6. Shared upload limits from config (FND-006): an allowlist of MIME types plus magic-byte sniffing (do not trust `file.mimetype`), max **25 MB per file, 8 files and 100 MB total per draft or project brief** (PRD §8.3). Chat uses the same per-file rule (§13.6), so lower `CHAT_ATTACHMENT_MAX_BYTES` from 50MB to 25MB. Reject SVG and HTML (already excluded in chat).
7. Alert when the scan backlog exceeds 50 items (OPS-002).

**API.** Shared response for every upload endpoint (drafts, chat, deliverables, snapshots, verification):
```json
{ "id": "6f1c…", "fileName": "brand-guide.pdf", "mimeType": "application/pdf", "sizeBytes": 1832211, "scanStatus": "pending", "createdAt": "2026-12-01T10:00:00Z" }
```
Download: `GET …/files/:fileId` returns `200 { "url": "https://…signed…", "expiresAt": "2026-12-01T10:15:00Z" }`. Errors: 404 (not visible or not owned), 409 `{"message":"This file is still being checked"}` while pending, 410 when infected or removed.

**Validations and edge cases.** File names are sanitised for display only. Zero-byte files are rejected. Duplicate upload (same sha256 on the same draft) returns the existing row. Content-Disposition is always `attachment`.

**Acceptance criteria.** No public URL serves any upload. Downloads return a signed URL that expires within 15 minutes and fails for another user. An EICAR test file is rejected. The limits of 8 files, 25MB and 100MB are enforced server-side with 400 and field errors.

**Testing.** Unit: limit calculator, MIME sniffing. Integration: EICAR end to end with the scanner stub. Security: unauthenticated GET on old `/uploads/...` paths returns 404.

---

## FND-005 · Append-only audit log service

| Field | Value |
|---|---|
| Module | Foundation / Audit |
| Priority | High (P0 requirement) |
| Status | Partially Implemented (`AuditLog` model; written on register and moderation only) |
| PRD reference | §4.1 RULE (QQD disbursement log), §12.4, FR-AX-004, FR-SV-004, FR-PO-005, BR-031, AC-32 |
| Frontend | None (AdminX not built) |
| Dependencies | None |

**Description.** Every privileged action and every money movement must be logged immutably with actor, role, action, target, before and after values, timestamp and IP. No role, including founder, may edit or delete an entry.

**Missing work.**
1. `AuditService.record(tx, { actorId, role, action, targetType, targetId, before, after, ip, requestId })` that must be called **inside** the same DB transaction as the change it records.
2. An action catalogue (`src/common/audit/audit-actions.ts`) covering at least: `QUOTE_SET, QUOTE_UPDATED, PAYMENT_CAPTURED, REFUND_EXECUTED, PAYOUT_EXECUTED, PAYOUT_FAILED, RESERVE_HELD, RESERVE_RELEASED, ROLE_APPOINTED, ROLE_REVOKED, USER_SUSPENDED, USER_REMOVED, MESSAGE_MODERATED, CONFIG_CHANGED, DOER_VERIFIED, DOER_REJECTED, SUPERVISOR_ASSIGNED, DOER_OFFERED, WORKING_LINK_SET, PROJECT_DELIVERED, PAYOUT_RELEASED_SILENT, LIABILITY_DECIDED, CREDITS_ISSUED, CREDITS_REDEEMED, CREDITS_RESTORED`.
3. Immutability at the DB level: a migration adds a trigger `audit_logs_no_update_delete` that raises on UPDATE and DELETE, and revokes UPDATE and DELETE from the application DB role.
4. Capture the IP from the `X-Forwarded-For` first hop (trust proxy configured) and add `request_id`.
5. Redact secrets from before and after (`payoutDetailsEncrypted`, tokens, PAN).

**Database changes.** `ALTER TABLE audit_logs ADD COLUMN request_id text;` Trigger and grants as above. Index `(target_type, target_id, created_at)` and `(actor_id, created_at)`.

**Acceptance criteria.** An attempted `UPDATE audit_logs` from the app connection fails. Every action listed in AC-32 produces exactly one audit row (asserted in the respective feature tickets' tests).

**Testing.** Migration test for the trigger. Unit test that record() runs inside the caller's transaction (a rollback removes the audit row).

---

## FND-006 · Business configuration service

| Field | Value |
|---|---|
| Module | Foundation / Config |
| Priority | High |
| Status | Not Started |
| PRD reference | §3.3 DEV, §8.3 DEV, §11.1 DEV (rate reference), §12.1 Configuration, §17.8 `config`, FR-AX-005 |
| Frontend | AX `pages/create-work/CreateWorkFlow.tsx` (categories), DL `features/skills/catalog.ts` (hard-coded taxonomy) |
| Dependencies | FND-005 |

**Description.** All business values must be editable without a code release: categories and question sets, rate reference, level thresholds and percentages, referral amounts, the credit cap, urgency guidance, SLA targets, upload limits and the concurrency cap.

**Missing work.**
1. Table `config (key text pk, value_json jsonb not null, version int not null, updated_by uuid, updated_at timestamptz)` plus `config_history` (append-only copy on every change).
2. `ConfigService.get<T>(key)` with zod-validated schemas per key, a 60s in-process cache and cache busting on write.
3. Seed keys with PRD defaults:

| Key | Default (PRD) |
|---|---|
| `categories` | 8 categories plus "something-else" with question sets from §8.3 (see SUB-001) |
| `levels` | `[{level:1,minProjects:0,minRating:null,cutPct:35},{level:2,minProjects:10,minRating:4.0,cutPct:45},{level:3,minProjects:30,minRating:4.0,cutPct:55}]`, demotion `{avgBelow:3.5, window:10}` |
| `doer.concurrencyCap` | 3 |
| `offer.expiryMinutes` | 120 |
| `credits.capPct` | 30 |
| `credits.referralAmountInrMinor` | **Needs Verification** (PRD: "configurable", no default) |
| `doerReferral.bonusInrMinor` | 10000 to 20000 (₹100 to ₹200); default 10000 |
| `revisions.free` | 3 |
| `flags.max` | 3 |
| `sla` | quote 30m (escalate 45m), assignment 15m (30m), sourcing 2h, QC 4h (8h), disbursement 24h, moderation 15m, progress stale 48h, silent release 14d, quote auto-cancel +24h |
| `reserve` | `{ pct: 10, holdDays: 90 }` |
| `uploads` | `{ maxFiles: 8, maxFileBytes: 26214400, maxTotalBytes: 104857600, mimeAllowlist: [...] }` |
| `tds` | `{ section: "194J", ratePct: 10, annualThresholdInrMinor: NEEDS_VERIFICATION }` |
| `currencies` | `["INR","USD","GBP","AUD","EUR","AED","CAD"]` |
| `rateReference` | rows `{category, scopeBand, currency, lowMinor, typicalMinor, highMinor}` (empty) |

4. Public read of the non-sensitive subset through SUB-001. Admin write through AX-006.

**Acceptance criteria.** Changing `revisions.free` in the DB changes the behaviour of PRJ-006 within 60s without a deploy. Invalid JSON for a key is rejected by its schema.

**Testing.** Unit tests per schema. Integration test of cache invalidation.

---

## FND-007 · Rate limiting for auth, messages, uploads and support

| Field | Value |
|---|---|
| Module | Foundation / Security |
| Priority | High |
| Status | Partially Implemented (chat has 20/min in `ChatService.enforceRateLimit`) |
| PRD reference | NFR-019, §18.1 (`request-code` rate limited), §13.6, §18.7 429 |
| Frontend | AX `services/apiClient.ts` (surfaces `message`), DL `lib/user-error.ts` |
| Dependencies | None (Redis recommended if multi-instance; see CH-005) |

**Missing work.** Add `@nestjs/throttler` with a Redis store and named policies:

| Policy | Limit | Key |
|---|---|---|
| `otp-request` | 3 per 10 min per email, 10 per hour per IP | email + IP |
| `otp-resend` | one per 60 s per email (PRD §8.7) | email |
| `otp-verify` | 10 per 10 min per IP | IP |
| `check-identity` | 10 per min per IP | IP |
| `upload` | 30 per 10 min per user or draft token | user/draft |
| `support-create` | 5 per hour per user or IP; public contact 3 per hour per IP | user/IP |
| `messages` | existing 20 per min per user (keep) | user |
| `default` | 300 per min per user | user |

A 429 response carries a `Retry-After` header and a `retryAfter` body field (the filter already supports this).

**Acceptance criteria.** The fourth OTP request inside 10 minutes for the same email returns 429 with `retryAfter`. Limits are configurable through FND-006.

**Testing.** E2E for each policy with a fake clock.

---

## FND-008 · Remove fabricated and demo data from runtime responses

| Field | Value |
|---|---|
| Module | Foundation / Data hygiene |
| Priority | High |
| Status | Not Started |
| PRD reference | FR-MK-003, BR-033, BR-034, FR-DO-017, §4.3 (no internal role names), §2.6 anonymity |
| Frontend | AX `services/types.ts` (`clientTier`, `escrowProtection`, `accountManager`), `pages/ProfileSettingsPage.tsx`, `context/AppContext.tsx` |
| Dependencies | None |

**Description and verified defects.**
- `NotificationsService.seedDemoNotifications` inserts 4 fake notifications on first read (`notifications.service.ts`).
- `TicketsService.seedDemoTicket` inserts a fake ticket on first list (`tickets.service.ts`).
- `UsersService.getMe` returns `clientTier:'ENTERPRISE'`, `escrowProtection:'100% Safeguarded'`, `activeSupervisorsCount:4` and a fake `accountManager` with a phone number (`users.service.ts:20-44`).
- `UsersService.getSessions` invents `device:'Chrome on Windows 11'` and `location:'Mumbai, India'`.
- `WorkService.getTemplates` returns budgets. `getCategories` returns named supervisors with ratings.
- `ClientProfile.escrowInvoiceNotify` (column and API field) and the Swagger text "default for escrow funding" (`users.controller.ts`).
- `TicketsService.createTicket` copy: "A supervisor lead will review your case" (internal role name).

**Missing work.** Delete the seeding functions and fabricated fields. Return real data or `null`. Rename `escrowInvoiceNotify` to `invoiceNotify` (migration plus a DTO alias kept for one release). Replace copy with "Our Support team will reply within …" using the SLA from config.

**Acceptance criteria.** A new user calling `GET /notifications` and `GET /tickets` gets empty lists. A repository grep for `escrow` (case-insensitive) in `src/` and `prisma/` returns no matches except migration history. `GET /users/me` contains no `accountManager`, `clientTier` or `escrowProtection`.

**Testing.** Update existing unit specs that expect seeding. Add a CI grep check for banned words (`escrow`), mirroring DL `scripts/copy-guard.mjs`.

---

## FND-009 · Security configuration hardening

| Field | Value |
|---|---|
| Module | Foundation / Security |
| Priority | High |
| Status | Partially Implemented (Helmet defaults, CORS) |
| PRD reference | NFR-010, NFR-021, NFR-022, NFR-025 |
| Frontend | None |
| Dependencies | None |

**Verified defects.** A hard-coded JWT fallback secret `'super-secret-assignx-jwt-key-2026'` appears in `auth.module.ts`, `jwt-auth.guard.ts`, `auth.service.ts` (twice) and `work.controller.ts`. There is no env validation. Helmet runs with defaults (CSP not tuned for the API, HSTS not explicit). `trust proxy` is unset, so `req.ip` is the load balancer.

**Missing work.**
1. Env schema validation at boot (zod or Joi in `ConfigModule.forRoot({ validate })`): `JWT_SECRET` (≥32 chars, required), `DATABASE_URL`, `CORS_ORIGINS`, and the provider keys added by later tickets. Boot fails when any is missing in production.
2. Remove every fallback secret and read through `ConfigService` only.
3. Helmet: `contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }` for API JSON, `hsts: { maxAge: 31536000, includeSubDomains: true, preload: true }`, `referrerPolicy: 'no-referrer'`, `noSniff`.
4. `app.set('trust proxy', <configured hops>)`.
5. Optional IP allowlist middleware for `/api/v1/portal/*` and `/api/v1/admin/*` driven by env `STAFF_IP_ALLOWLIST` (NFR-025 "where operationally feasible"). When the variable is empty it is disabled.
6. Swagger disabled in production regardless of env (`SWAGGER_ENABLED` honoured only when `NODE_ENV !== 'production'`).

**Acceptance criteria.** The app refuses to boot without `JWT_SECRET` in production. Response headers include HSTS, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. With an allowlist set, a portal call from another IP returns 404.

**Testing.** Boot test with missing env. Header snapshot test.

---

## FND-010 · Background job scheduler and idempotent job runner

| Field | Value |
|---|---|
| Module | Foundation / Infrastructure |
| Priority | High |
| Status | Not Started |
| PRD reference | §5.2 DEV (15-minute monitor), FR-SU-012, §6.8 (quote expiry), §10.5 (offer expiry), §10.7 (14-day release), §14.6 (90-day reserve), §16.5 (batching), BR-024, NFR-052, NFR-056 |
| Frontend | None |
| Dependencies | None |

**Missing work.**
1. Add a durable queue (BullMQ on Redis) plus `@nestjs/schedule` for cron triggers. Jobs are idempotent: each carries a deterministic `jobId` (for example `quote-expire:{projectId}:{quoteVersion}`).
2. A `JobsModule` with registered processors (implemented in their feature tickets): `draft-cleanup` (daily), `quote-reminder`, `quote-expire`, `quote-autocancel`, `offer-expiry`, `offer-expiry-warning`, `stalled-monitor` (every 15 min), `progress-stale` (hourly), `approval-reminder` (day 3, 7), `silent-release-eligibility` (daily), `reserve-release` (daily), `pan-doc-deletion` (daily), `hard-delete-accounts` (daily), `file-scan`, `notification-dispatch`, `webhook-retry`, `payout-retry`, `level-recalc`.
3. A dead-letter queue with an alert after the final retry (NFR-052). Exponential backoff defaults (5 attempts, base 30 s).
4. `GET /api/v1/admin/jobs/health` (ADMIN) returning queue depths and failed counts, for OPS-002.

**Acceptance criteria.** A job enqueued twice with the same `jobId` runs once. A failed job retries with backoff, lands in the DLQ and raises an alert.

**Testing.** Integration with Redis test container. Unit tests per processor live in their feature tickets.

---

## FND-011 · Money and currency primitives

| Field | Value |
|---|---|
| Module | Foundation / Money |
| Priority | High |
| Status | Not Started |
| PRD reference | §14.2, FR-PY-006/007, BR-029, AC-25 |
| Frontend | AX `services/types.ts` / `types/index.ts` (`budget: number`, `currency: string` such as "INR (₹)"); DL `lib/paise.ts` (`toPaise`) |
| Dependencies | FND-006 |

**Description.** Money must be integer minor units with an explicit ISO 4217 code. Today `Project.currency` defaults to `"INR (₹)"`, `estimatedBudget` defaults to 75000 with no unit, and `ClientProfile.currency` mixes `"INR"` with `"INR (₹)"`.

**Missing work.**
1. `src/common/money/`: a `Money` value type `{ amountMinor: bigint; currency: Currency }`, `Currency` enum (`INR, USD, GBP, AUD, EUR, AED, CAD`), minor-unit exponents (all 2), safe add, subtract and percentage helpers with banker's-rounding rules documented (percentages round **down** for payouts and credits, so they never over-pay).
2. Store amounts as `BigInt` (Postgres `bigint`) in new money columns. Serialise as JSON strings or numbers safely (numbers are acceptable while values stay below 2^53; document the choice). DL already coerces strings with `toPaise`.
3. `FxService.recordCaptureRate(currency, rate, source, at)`. The rate source is **Needs Verification**: prefer the rate Razorpay reports on the captured payment if available, otherwise a configured provider.
4. Normalise existing `currency` values with a data migration (`"INR (₹)"` becomes `"INR"`).
5. Currency selection: the client currency is set from locale at signup, and the client may change it in settings only before their first quote (PRD §14.2). Enforced in ACC-001.

**Acceptance criteria.** No `Float` or `Decimal` money columns remain in the new schema except FX rates (`Decimal(18,8)`). Helper unit tests cover 30% cap rounding, 10% TDS rounding and 10% reserve rounding.

**Testing.** Property-based tests on add, subtract and percentage.

---

## FND-012 · Field-level validation error contract

| Field | Value |
|---|---|
| Module | Foundation / API conventions |
| Priority | Medium |
| Status | Partially Implemented (filter joins messages into one string) |
| PRD reference | §18.7 (400: "render inline field errors from the response body"), NFR-036 |
| Frontend | AX `services/apiClient.ts` (handles `message` string or array); DL `lib/user-error.ts` |
| Dependencies | None |

**Missing work.** Configure `ValidationPipe({ exceptionFactory })` to produce `{ message: "Validation failed", fieldErrors: { "<path>": ["…"] } }` using dotted paths for nested DTOs (`answers.word_count`). Extend `GlobalExceptionFilter` to pass `fieldErrors` through. Keep `message` as a human-readable summary for existing clients.

**Acceptance criteria.** POST with a 10-character description returns 400 with `fieldErrors.description`. Existing frontends still display `message`.

**Testing.** Filter unit test. E2E on one DTO with nested errors.

---

# Module: Authentication and Sessions (AUTH)

## AUTH-001 · Deliver email OTP through Resend and harden OTP issuance

| Field | Value |
|---|---|
| Module | Auth |
| Priority | **Critical** |
| Status | Partially Implemented (OTP generated and hashed, never sent) |
| PRD reference | §3.1 (passwordless email OTP), §8.7, §10.2, §18.1 `request-code`, NFR-019 |
| Frontend | AX `services/authService.ts` (`requestCode`, `verifyCode`), `pages/LoginPage.tsx`; DL `features/auth/api.ts` (`sendEmailOtp`, `verifyEmailOtp`), `features/auth/SignInPage.tsx` |
| Dependencies | NT-002 (Resend client), FND-007 |

**Existing implementation.** `AuthService.requestCode` (`auth.service.ts:254`) creates an `otps` row with a bcrypt hash, a 10-minute expiry and identical responses. `verifyCode` checks 5 attempts and consumes the code. The code is only logged (`[AUTH-DEV] OTP code …`).

**Missing work.**
1. Generate the code with `crypto.randomInt(0, 1_000_000)` zero-padded to 6 digits, replacing `Math.random`.
2. Send through Resend using the brand template for the surface (AssignX or Dolancer, BR-003 brand split). The OTP email copy is "Your AssignX code is 123456. It expires in 10 minutes."
3. Remove the OTP log line. In development only, log when `NODE_ENV=development` **and** `AUTH_DEV_LOG_OTP=true`.
4. Invalidate earlier unconsumed codes for the same email and purpose when a new one is issued.
5. Resend cooldown: 60 s between requests for the same email and purpose (PRD §8.7). Respond 429 with `retryAfter`.
6. Lock: after 5 failed attempts only resend remains (already true), and the response must say so.
7. Keep the response identical regardless of whether the account exists.
8. Store `ip` and `userAgent` on the OTP row for fraud review.

**API.** `POST /api/v1/auth/request-code` (Public).
Request:
```json
{ "email": "jane@acme.com", "purpose": "LOGIN", "surface": "assignx" }
```
`surface` is one of `assignx | dolancer | portal` (added here and used by AUTH-002). `purpose` is one of `LOGIN | REGISTER`.
Success `200`:
```json
{ "success": true, "message": "If the email is valid, a 6-digit code has been sent.", "resendAvailableInSeconds": 60, "expiresInSeconds": 600 }
```
Errors: 400 invalid email or surface; 429 `{ "message": "Please wait before requesting another code", "retryAfter": 42 }`.

`POST /api/v1/auth/verify-code`: response errors extended:
- 400 `{"message":"Invalid verification code.","attemptsRemaining":3}`
- 400 `{"message":"Verification code has expired.","code":"OTP_EXPIRED"}`
- 423 `{"message":"Too many attempts. Request a new code.","code":"OTP_LOCKED"}`

**Database changes.** `otps`: add `ip text`, `user_agent text`, `surface text`, `invalidated_at timestamptz`.

**Acceptance criteria.** A real email arrives in staging through Resend. A second request within 60 s returns 429. Five wrong codes lock that code. A new request issues a fresh code and invalidates the old one.

**Testing.** Unit tests with a mocked mailer. E2E for cooldown and lock. A test that the response body is identical for existing and non-existing emails.

---

## AUTH-002 · Surface-scoped OTP sign-in and account creation (client, doer, internal)

| Field | Value |
|---|---|
| Module | Auth |
| Priority | **Critical** |
| Status | Partially Implemented |
| PRD reference | §3.1 (cross-surface identity block), §8.6, §10.2, §17.1, FR-SU-007/008, FR-DO-002/003, BR-026/027, AC-12, AC-13 |
| Frontend | AX `pages/LoginPage.tsx`, `services/authService.ts`; DL `features/auth/SignInPage.tsx`, `features/auth/CountryOnboardingPage.tsx` |
| Dependencies | AUTH-001, FND-001, FND-003 |

**Description.** Today `verifyCode` logs **any** existing user into whichever surface called it (a doer can sign into AssignX), and there is no OTP-based account creation. `/auth/register` uses passwords and an optional DOB. The PRD model is passwordless: the OTP proves email ownership, and the account is created only after verification with an enforced age gate and cross-surface block.

**Missing work.**
1. Add `surface` to `request-code` and `verify-code`. The allowed roles per surface are `assignx: [CLIENT]`, `dolancer: [DOER]` and `portal: [QQD, SUPERVISOR, SUPPORT, ADMIN, FOUNDER]`. An existing user whose role is not allowed on that surface gets the same generic failure as a wrong code. Do not reveal the role.
2. Change `verify-code` for an unknown email to return a short-lived **signup token** (JWT, 30 min, `purpose:"signup"`, `email`, `surface`) instead of a bare `userExists:false`.
3. New endpoint `POST /api/v1/auth/signup` (Public, requires a signup token) for the Dolancer and standalone AssignX signup. AssignX's in-flow signup goes through SUB-004.
4. Enforce DOB as **required** with age ≥ 18 computed in UTC at creation. Enforce E.164 phone, cross-surface uniqueness of email and phone, and blacklist matching (phone hash) against the AX-005 blacklist.
5. The cross-surface error copy is exactly as PRD §8.6: "This email is already registered on our expert platform. Please use a different email, or contact support if you think this is a mistake." Include `supportUrl`. For the doer surface the mirror copy is "This email is already registered on AssignX…" (**Needs Verification**: PRD only gives the client-side copy).
6. Remove `registeredRole` from `/auth/check-identity` responses. Return `{ available: false, reason: "cross_surface" | "same_surface" }` only.
7. **Needs Product Decision:** whether `/auth/login` (password), `/auth/forgot-password`, `/auth/reset-password` and `PUT /users/me/password` remain in V1. If kept, the login must require `expectedRole`/`surface`, and reset must revoke all sessions. If removed, delete them with the AX LoginPage migration.

**API: `POST /api/v1/auth/verify-code`** (Public)
Request:
```json
{ "email": "jane@acme.com", "code": "482913", "purpose": "LOGIN", "surface": "dolancer" }
```
Success (existing account, sets session cookie per AUTH-003) `200`:
```json
{ "verified": true, "userExists": true, "user": { "id": "u_…", "role": "DOER", "fullName": "Jane Doe", "onboarding": { "profileComplete": false } } }
```
Success (new email) `200`:
```json
{ "verified": true, "userExists": false, "signupToken": "eyJ…", "expiresInSeconds": 1800 }
```

**API: `POST /api/v1/auth/signup`** (Public, `Authorization: Signup <signupToken>`)
Request:
```json
{ "fullName": "Jane Doe", "phoneE164": "+919876543210", "whatsappE164": "+919876543210", "dateOfBirth": "1998-04-02", "country": "IN", "timezone": "Asia/Kolkata", "termsVersion": "dolancer-tos-2026-11", "privacyVersion": "dolancer-privacy-2026-11", "referralCode": "MAYA-7F3K", "deviceFingerprint": "fp_…" }
```
Success `201` (session cookie set):
```json
{ "user": { "id": "u_…", "role": "DOER", "fullName": "Jane Doe", "email": "jane@acme.com" }, "next": "/onboarding/profile" }
```
Errors: 400 field errors (name 2 to 80, E.164, DOB format); 400 `{"code":"UNDER_18","message":"You must be 18 or over to use Dolancer."}`; 409 `{"code":"CROSS_SURFACE","message":"…","supportUrl":"https://dolancer.in/contact"}`; 409 `{"code":"ACCOUNT_EXISTS"}`; 401 invalid or expired signup token; 403 `{"code":"BLOCKED"}` on a blacklist match (generic copy, no detail).

**Business logic (signup).**
1. Verify the signup token signature, purpose and expiry. The email comes from the token, never from the body.
2. Compute age in UTC. Reject under 18.
3. In a transaction: check the email and phone unique constraints (catch P2002 and map to `CROSS_SURFACE` or `ACCOUNT_EXISTS` by looking up the role of the clashing row), check blacklist hashes, then create `users` plus the role profile (`doer_profiles` with a unique `doer_code` from a DB sequence, format `R-1042`; `client_profiles` with a referral code). Record terms acceptance (`terms_acceptances` row: user, document, version, accepted_at, ip). Record referral attribution (DO-012 / CR-002). Write an audit row `USER_REGISTERED`.
4. Issue the session (AUTH-003).

**Database changes.** `users.date_of_birth` NOT NULL for new rows (enforce in the service; legacy rows nullable). New table `terms_acceptances(id, user_id, document text, version text, accepted_at timestamptz, ip text)`. `doer_profiles.doer_code` generated from `doer_code_seq` (fixes the `Math.random` 4-digit collision risk in `auth.service.ts:98`). `users.country text`, `users.whatsapp_e164 text null` (unique across users when present; **Needs Verification** whether WhatsApp must also be unique; the PRD makes `phone_e164` unique).

**Validations and edge cases.** Email always lowercased and trimmed (the DTO already does this). Signup token reuse after the account exists returns 409. A phone number in use by a removed doer is matched through the blacklist (AX-005). DOB in the future is a 400.

**Acceptance criteria.** AC-12: an email registered as a doer cannot create a client account, with a clear message and support route. AC-13: DOB under 18 is blocked on both surfaces. A doer's OTP on surface `assignx` does not create a session.

**Testing.** Unit: age calculator at boundary dates (18th birthday today, leap day). E2E: every error code. Cross-surface matrix for email and phone across client, doer and internal.

---

## AUTH-003 · Session security: HTTP-only cookies and hashed, rotating refresh tokens

| Field | Value |
|---|---|
| Module | Auth |
| Priority | High |
| Status | Partially Implemented |
| PRD reference | NFR-011, §18.1, §9.5 (security section) |
| Frontend | AX `services/apiClient.ts` (localStorage tokens, refresh on 401); DL `providers/AuthProvider`, `lib/session-purge.ts` |
| Dependencies | AUTH-002 |

**Verified defects.** Tokens are returned in JSON and stored in `localStorage` by AX. `refresh_tokens.token_hash` stores the **raw** token (`auth.service.ts:691-697`, `refreshToken()` looks up by the raw value). There is no rotation. `userAgent` and `ipAddress` are never set. The access JWT (1 day) stays valid after logout.

**Missing work.**
1. Issue `ax_session` (access, 15 min) and `ax_refresh` (opaque, 30 days rolling) as `HttpOnly; Secure; SameSite=Lax` cookies scoped per surface domain. Keep the bearer header accepted for the socket handshake and portal tooling during migration, behind a flag.
2. Store `sha256(refreshToken)`. Rotate on every refresh: revoke the old one, issue a new one, and keep a `family_id`. On reuse of a revoked token, revoke the whole family (theft detection).
3. Persist `user_agent`, `ip` and `last_used_at` per session.
4. Add `sid` (session id = refresh family id) to the access JWT. `JwtAuthGuard` rejects JWTs whose `sid` is revoked, using a cached revocation check, so logout is effective immediately.
5. CSRF: double-submit token header `X-CSRF-Token` for state-changing requests when using cookies.
6. The Socket.IO handshake reads the cookie (update `chat.gateway.ts authenticate`).

**API.**
- `POST /api/v1/auth/refresh` (cookie) returns `204` and sets new cookies. 401 on an invalid or reused token.
- `POST /api/v1/auth/logout` (Session) revokes the current family, clears cookies and returns `204`.

**Database changes.** `refresh_tokens`: rename to `sessions` or add `family_id uuid`, `last_used_at`, `revoked_reason`. Backfill: revoke all existing tokens (they are raw; force re-login).

**Acceptance criteria.** No token value is readable from JS. A refresh token is unusable after one use. Logout invalidates the access token within 60 s at most (cache TTL).

**Testing.** E2E cookie flow. Refresh reuse detection test. Socket auth through cookie.

---

## AUTH-004 · `GET /auth/session`, `POST /auth/logout-all` and login history

| Field | Value |
|---|---|
| Module | Auth |
| Priority | High |
| Status | Partially Implemented (`GET /auth/me`, `GET/DELETE /users/me/sessions`) |
| PRD reference | §18.1 (`/api/session`, `/api/auth/logout-all`), §9.5 Security (active sessions, log out everywhere, login history) |
| Frontend | AX `pages/ProfileSettingsPage.tsx` (sessions list, revoke); DL `providers/AuthProvider` |
| Dependencies | AUTH-003 |

**Missing work.**
1. `GET /api/v1/auth/session` (Session) returns the current user, role, surface and onboarding state. It replaces the role-agnostic `GET /auth/me` (keep `/auth/me` as an alias for one release).
2. `POST /api/v1/auth/logout-all` (Session) revokes every session family for the user, including the current one.
3. Login history: table `login_events(id, user_id, at, ip, user_agent, method ('otp'|'password'|'google'), success bool)`. `GET /api/v1/users/me/login-history?limit=20`.
4. Fix `GET /users/me/sessions`: `isCurrent` from `sid`, and real `device` parsed from the UA (no invented values; `null` when unknown).

**`GET /api/v1/auth/session` → 200**
```json
{
  "user": { "id": "u_1", "role": "CLIENT", "fullName": "Jane Doe", "email": "jane@acme.com", "status": "ACTIVE" },
  "surface": "assignx",
  "onboarding": { "profileComplete": true, "hasDraft": true },
  "client": { "currency": "INR", "segment": "BUSINESS" }
}
```
For a doer, `onboarding` is `{ "profileComplete": true, "termsAccepted": true, "verificationStatus": "UNVERIFIED", "readiness": { "done": 2, "total": 4 } }` (DO-004). For staff it is `{ "segment": "QQD" }`.

**`GET /api/v1/users/me/sessions` → 200**
```json
[{ "id": "s_1", "device": "Chrome 131 on Windows", "ip": "203.0.113.7", "createdAt": "…", "lastUsedAt": "…", "isCurrent": true }]
```

**Acceptance criteria.** After `logout-all`, every other device receives 401 on its next call. Login history records failed OTP attempts.

**Testing.** E2E with two sessions.

---

## AUTH-005 · Fix 2FA challenge bypass and secret leakage

| Field | Value |
|---|---|
| Module | Auth |
| Priority | **Critical** (security) |
| Status | Partially Implemented (feature not in PRD; **Needs Product Decision** on keeping 2FA) |
| PRD reference | NFR-012 (security), §18.1 (auth surface); 2FA itself is not in the PRD |
| Frontend | AX `pages/ProfileSettingsPage.tsx` (`setup2FA`, `enable2FA`), `pages/LoginPage.tsx` / `context/AppContext.tsx` (`validate2FAUser`); DL `features/auth/api.ts` (MFA enroll, verify) |
| Dependencies | AUTH-003 |

**Verified defects.**
1. `POST /auth/2fa/validate` accepts `{ email, code }`, never checks the `tempToken` issued by `/auth/login`, and issues full tokens. Anyone with the TOTP (or a stolen backup code) bypasses the password, and the `tempToken` is never stored.
2. `setup2FA` sends the otpauth URL (containing the secret) to `api.qrserver.com`.
3. Backup codes are stored in plaintext. `twoFactorSecret` is stored in plaintext.
4. There is no disable endpoint and no rate limit on validate.

**Missing work (if 2FA is kept).** Store the login challenge `{ id, userId, expiresAt (5 min), attempts }` and require `challengeId` on validate. Generate the QR server-side (the `qrcode` lib) as a data URL. Encrypt the secret at rest (column encryption key from KMS or env). Store backup codes as hashes. Add `POST /auth/2fa/disable` (requires a current TOTP). Rate-limit validate to 5 attempts per challenge. **If 2FA is dropped:** remove the endpoints and columns, with the frontend change.

**`POST /api/v1/auth/2fa/validate`** Request `{ "challengeId": "c_…", "code": "123456" }`. Returns 200 with the session or 401 `{"message":"Invalid code"}`, and 410 when the challenge has expired.

**Acceptance criteria.** Validate without a valid challenge returns 401. A secret never leaves the server except inside the setup response to the user.

**Testing.** E2E bypass regression test.

---

## AUTH-006 · Social login: verify provider tokens or disable

| Field | Value |
|---|---|
| Module | Auth |
| Priority | **Critical** (security) |
| Status | Needs Product Decision (not in PRD; account-takeover defect today) |
| PRD reference | §3.1 (passwordless OTP only), §8.6 (age gate, cross-surface), BR-026/027 |
| Frontend | AX `context/AppContext.tsx:143` (`socialLoginUser` sends `idToken: "social_token_" + Date.now()`); DL `features/auth/api.ts` `signInWithGoogle`, `features/auth/AuthCallbackPage.tsx` |
| Dependencies | AUTH-002, AUTH-003 |

**Verified defect.** `AuthService.socialLogin` does not verify `idToken`. It trusts the posted `email` and issues a 30-day session, so any account can be taken over. New accounts skip the age gate and the cross-surface check.

**Missing work.**
1. **Immediately:** disable `POST /auth/social` (return 404) until a decision is made.
2. If Google sign-in is kept (Dolancer uses it): implement the OAuth authorization-code flow server-side (`GET /api/v1/auth/google/start?surface=dolancer&next=/dashboard` redirects to Google; `GET /api/v1/auth/google/callback` exchanges the code, verifies the ID token signature, `aud`, `iss`, `email_verified=true`). Then either log in an existing user (surface-role check as in AUTH-002) or issue a signup token so the user still completes DOB, phone and terms through `POST /auth/signup`. GitHub is removed unless product confirms it.
3. `next` is validated against an allowlist of internal paths (DL `lib/safe-next.ts` does the same client-side).

**Acceptance criteria.** Posting a fabricated token cannot produce a session. A Google user under 18 cannot complete signup. A Google email registered as a doer cannot become a client.

**Testing.** Unit tests with mocked Google JWKS. E2E callback test.

---

# Module: Data Model Realignment (DM)

## DM-001 · Realign the Project model and lifecycle to PRD §17.4

| Field | Value |
|---|---|
| Module | Data model / Projects |
| Priority | **Critical** (blocks nearly every project ticket) |
| Status | Partially Implemented (a `projects` table exists with a different shape) |
| PRD reference | §3.3 DEV (category slug), §9.2 (statuses), §14.2 DEV, §17.4, §17.7, FR-PR-012, BR-029, BR-032 |
| Frontend | AX `types/index.ts` (`Project`, `ProjectStatus`, `Milestone`, `Phase`), `services/workService.ts` (`mapBackendProjectToFrontend`, `mapStatusToFrontend`); DL `types/database.ts` (`ProjectStatus`, `ProjectsDoerRow`) |
| Dependencies | FND-011 |

**Description.** The current `Project` (see `prisma/schema.prisma`) has budget, phase and milestone fields, a 9-value category enum and statuses `DRAFT, UNDER_REVIEW, IN_PROGRESS, IN_REVIEW, COMPLETED, CANCELLED`. The PRD requires seven statuses, a config-driven category slug, a quote with currency and FX, internal cost and margin, lifecycle timestamps and counters.

**Missing work (migration `2026xxxx_project_prd_alignment`).**
1. `ProjectStatus` enum becomes `AWAITING_QUOTE, AWAITING_PAYMENT, IN_PROGRESS, IN_REVIEW, DELIVERED, COMPLETED, CANCELLED`. Data mapping: `UNDER_REVIEW` to `AWAITING_QUOTE`. `DRAFT` rows move to the new `drafts` table (SUB-002) and are deleted from `projects`. Others map one to one.
2. Columns (snake_case in DB):

| Column | Type | Notes |
|---|---|---|
| `code` | text unique | `AX-000123` from sequence `project_code_seq` (replace random `AX-4B9F21`; keep old codes for existing rows) |
| `category` | text | slug from config (replace `WorkCategory` enum; map old values: WEBSITE_DEVELOPMENT/MOBILE_APP_DEVELOPMENT to `it-software`, UI_UX_DESIGN/GRAPHIC_DESIGN to `design`, VIDEO_EDITING to `creative-media`, AI_AUTOMATION to `ai-automation`, DIGITAL_MARKETING to `marketing`, CONTENT_WRITING to `writing-content`, OTHER to `something-else`) |
| `title` | text | derived from the brief (first 80 chars) or client-set |
| `description` | text | 30 to 3000 chars (rename `outcome_description`) |
| `category_answers` | jsonb | answers keyed by question key, with the question-set version |
| `extra_notes` | text null | max 1000 ("Anything else we should know") |
| `urgency` | enum `STANDARD, EXPRESS, URGENT` | |
| `deadline_utc` | timestamptz null | replaces `deadline_date` (Date) |
| `deadline_option` | enum `NONE, H24, D2_3, WEEK, CUSTOM` | the quick option chosen |
| `quote_amount_minor` | bigint null | in `quote_currency` |
| `quote_currency` | char(3) | fixed from the client currency at submission |
| `quote_amount_inr_minor` | bigint null | INR equivalent at quote time |
| `quote_note` | text null | ≤500 |
| `quote_version` | int default 0 | |
| `delivery_duration_hours` | int null | |
| `quote_expires_at` | timestamptz null | |
| `quote_expired_at` | timestamptz null | set when the expiry job runs |
| `credits_applied_inr_minor` | bigint default 0 | |
| `expected_doer_cost_inr_minor` | bigint null | INTERNAL |
| `margin_inr_minor` | bigint null | INTERNAL |
| `qqd_id` | uuid null FK users | INTERNAL |
| `supervisor_id` | uuid null FK **users** | INTERNAL (see DM-002) |
| `progress_percent`, `progress_label`, `progress_updated_at` | int / text / timestamptz | supervisor-set |
| `flag_count`, `revision_count` | int default 0 | with check constraint `flag_count <= 3` |
| `razorpay_order_id`, `razorpay_payment_id` | text null unique | |
| `invoice_id` | uuid null FK invoices | (PAY-003) |
| `fx_rate` | decimal(18,8) null | at capture |
| `paid_amount_minor` | bigint null | captured amount |
| `paid_at`, `delivered_at`, `approved_at`, `payout_released_at`, `cancelled_at` | timestamptz null | `paid_at` is set only by the webhook handler |
| `cancellation_reason` | enum `CLIENT_CANCELLED, QUOTE_EXPIRED, SUPPORT_CANCELLED, REFUNDED` | |
| `idempotency_key` | text unique null | (SUB-004) |
| `delivery_note` | text null | |
| `delivered_by` | uuid null | INTERNAL |

3. Drop from the live model (move to an archive schema for one release, then delete): `budget_type`, `budget_min`, `budget_max`, `budget_fixed`, `estimated_budget`, `paid_amount` (int), `currency` (string), `timeline_type`, `deadline_text`, `deadline_date`, `progress` (default 5), `current_phase`, `current_milestone`, `is_quick_created`, `required_features`, `reference_links`, `preferred_tech` (the IT & Software question set captures these as answers instead), and tables `project_phases`, `milestones`, `project_activities` (lifecycle history comes from `project_events`, see PRJ-001).
4. Attachments table: add `draft_id`, `scan_status`, `client_visible bool default false`, `mime_type`, `size_bytes`, `sha256`. Make `project_id` nullable (draft files). Add a check that exactly one of `project_id` or `draft_id` is set.
5. Indexes: `(client_id, status, updated_at desc)`, `(status, created_at)` for queues, `(supervisor_id, status)`, `(qqd_id)`, a GIN trigram index on `title` and `code` for search.

**Business logic.** Status changes only through PRJ-001's `ProjectStateService` (enforced by code review and a lint rule banning `prisma.project.update({ data: { status } })` outside it).

**Validations and edge cases.** Legacy projects with milestone data: export milestones to an archive table so no data is destroyed. The migration must run in a transaction with a dry-run report script.

**Acceptance criteria.** Prisma schema matches the table above. All existing unit tests are updated. Old status values cannot be written.

**Testing.** Migration up and down on a seeded copy of the dev DB. Unit test for the category mapping.

---

## DM-002 · Supervisors are users: replace the public `supervisors` profile table

| Field | Value |
|---|---|
| Module | Data model / Staff |
| Priority | **Critical** |
| Status | Partially Implemented (Conflict) |
| PRD reference | §2.6 RULE (doer anonymity), §4.1, §4.3, §11.1 (load, categories, rating), §17.1, BR-002/003 |
| Frontend | AX `components/supervisor/SupervisorCard.tsx`, `services/workService.ts` (Supervisor mapping), `data/mockData.ts` |
| Dependencies | DM-001 |

**Description.** `Supervisor` (`prisma/schema.prisma`) is a public profile card (name, avatar, rating default 4.95, phone, email, bio) seeded with fictional people (`prisma/seed.ts`), linked to users through an optional `userId`, and returned to clients. The PRD defines supervisors as `users.role = SUPERVISOR`. The client only ever sees "Coordinator".

**Missing work.**
1. Create `staff_profiles(user_id pk, segment enum QQD|SUPERVISOR|SUPPORT, categories text[], verified_at, verified_by, active_project_count int, average_rating decimal(3,2) null, max_load_hint int default 4)`.
2. Migrate `projects.supervisor_id` to reference `users.id` (map through `supervisors.user_id`; rows without a user become null and are reported).
3. Drop the `supervisors` table and remove `prisma/seed.ts` supervisor seeds from any production seed path (dev-only seeds must use obviously fake data such as "Supervisor One").
4. Update `ChatAccessService.loadProject` (`supervisor: { select: { userId } }`) to read `project.supervisorId` directly.
5. Remove supervisor data from every client response (enforced by FND-003).

**Acceptance criteria.** No client endpoint returns a staff name, email, phone, avatar or rating. Chat access for the assigned supervisor still works (existing chat specs updated).

**Testing.** Chat access spec update. Leak test (FND-003) covers it.

---

# Module: Task Submission (SUB)

## SUB-001 · Category and question-set configuration API

| Field | Value |
|---|---|
| Module | Submission |
| Priority | **Critical** |
| Status | Partially Implemented (Conflict: `GET /work/categories` exists with the wrong data) |
| PRD reference | §3.3, §4.4, §8.2, §8.3 (all question sets and DEV note), §18.2 `GET /api/config/categories`, FR-SU-003, FR-MK-005, BR-003 |
| Frontend | AX `pages/create-work/CreateWorkFlow.tsx` (steps 2 and 3), `components/modals/QuickCreateModal.tsx` (category list), `components/landing/WorkCategoriesShowcase.tsx`, `services/workService.ts` (`getCategories`, `CategoryCard`); DL `features/skills/catalog.ts` (taxonomy for doer fields and sub-categories) |
| Dependencies | FND-006 |

**Description.** The frontend must render every category and question set from configuration so that adding a category needs no migration and no frontend release. The same taxonomy feeds doer fields and sub-categories (PRD §10.2). The current endpoint returns 9 hard-coded categories with named supervisors and ratings.

**Existing implementation.** `WorkService.getCategories` (`work.service.ts:127`) with supervisor cards. **Missing:** config-backed categories, question sets, sub-category taxonomy and discipline labels. Remove the supervisor data.

**API.** `GET /api/v1/config/categories` (Public, cacheable: `Cache-Control: public, max-age=300`, ETag = config version).

Success `200`:
```json
{
  "version": 3,
  "common": {
    "fields": [
      { "key": "description", "label": "What do you need done", "type": "textarea", "required": true, "validation": { "minLength": 30, "maxLength": 3000 } },
      { "key": "files", "label": "Reference files", "type": "files", "required": false, "validation": { "maxFiles": 8, "maxFileBytes": 26214400, "maxTotalBytes": 104857600 } },
      { "key": "extraNotes", "label": "Anything else we should know", "type": "textarea", "required": false, "validation": { "maxLength": 1000 } }
    ]
  },
  "categories": [
    {
      "slug": "writing-content",
      "name": "Writing & Content",
      "descriptor": "Articles, copy, scripts, editing and technical writing.",
      "icon": "pen-line",
      "expertLabel": "Writing Expert",
      "liveProgress": "viewer",
      "subCategories": [ { "slug": "blog-article", "name": "Blog or article" }, { "slug": "website-copy", "name": "Website copy" } ],
      "questions": [
        { "key": "writingType", "label": "What kind of writing", "type": "select", "required": true, "options": ["Blog or article","Website copy","Ad or sales copy","Script","Ghostwriting","Product descriptions","Technical documentation","Editing or proofreading","Other"] },
        { "key": "wordCount", "label": "Approximate word count", "type": "number", "required": false, "validation": { "min": 1, "max": 1000000 } },
        { "key": "audience", "label": "Who is the audience", "type": "short_text", "required": true, "validation": { "maxLength": 200 } },
        { "key": "tone", "label": "Tone", "type": "select", "required": true, "options": ["Formal","Conversational","Technical","Persuasive","Playful","Not sure"] },
        { "key": "brandVoice", "label": "Do you have a brand voice guide", "type": "yes_no_upload", "required": false },
        { "key": "seoTargets", "label": "Keywords or SEO targets", "type": "short_text", "required": false },
        { "key": "format", "label": "Do you need this in a specific format", "type": "select", "required": false, "options": ["Google Doc","Word","Markdown","Direct to CMS","Not fussed"] }
      ]
    }
  ],
  "urgencyTiers": [ { "value": "STANDARD", "label": "Our usual pace" }, { "value": "EXPRESS", "label": "Prioritised, faster turnaround" }, { "value": "URGENT", "label": "Top of the queue, fastest possible" } ],
  "deadlineOptions": ["NONE","H24","D2_3","WEEK","CUSTOM"],
  "segments": ["INDIVIDUAL","BUSINESS","AGENCY","OTHER"],
  "acquisitionSources": ["Google","Instagram","LinkedIn","A friend","WhatsApp","X","YouTube","Other"],
  "currencies": ["INR","USD","GBP","AUD","EUR","AED","CAD"]
}
```

**Business logic.**
1. Seed config `categories` with exactly the 9 PRD entries (§3.3) and their §8.3 question sets, field for field (keys, labels, types, options, required flags). "Something Else" has the single required `details` textarea (min 50) plus optional files.
2. Field `type` enum: `textarea, short_text, number, select, multi_select, yes_no, yes_no_not_sure, yes_no_upload, url, files`. The `validation` object is interpreted by the shared validator in SUB-002 and SUB-004.
3. `expertLabel` per §4.4. `liveProgress`: `viewer` for writing-content and research-business, otherwise `snapshots` (§9.3).
4. Never include prices, rates, supervisors or ratings (FR-MK-003/004, BR-003).
5. `GET /work/categories` stays for one release and returns the same payload. It is removed in SUB-005.

**Validations and edge cases.** Config writes (AX-006) validate the schema: unique slugs, unique question keys per category, select options non-empty. A deleted category stays resolvable for existing projects (soft `archived: true`, excluded from this public list).

**Acceptance criteria.** The response contains 9 categories matching PRD §3.3 and §8.3. Adding a category through config shows up without a deploy. No supervisor data is present.

**Testing.** Snapshot test of the seed. A schema validator test with invalid configs.

---

## SUB-002 · Anonymous server-side drafts

| Field | Value |
|---|---|
| Module | Submission |
| Priority | **Critical** |
| Status | Partially Implemented (drafts exist as `projects.status = DRAFT` for logged-in users only) |
| PRD reference | §6.1 steps 1 to 3, §7.3 (resume banner), §8.1 DEV, §18.2 `POST /api/drafts`, `PATCH /api/drafts/:id`, FR-MK-001/002, FR-SU-001/002/011/012 |
| Frontend | AX `components/landing/FiverrHeroSection.tsx` / `HeroWorkflow.tsx` (hero input), `components/modals/QuickCreateModal.tsx`, `pages/create-work/CreateWorkFlow.tsx` (step state), `services/workService.ts` (`getDrafts`, `updateDraft`, `deleteDraft`) |
| Dependencies | SUB-001, FND-010, FND-012 |

**Description.** A visitor must describe the task, answer category questions, set urgency and attach files before giving any personal details. The draft is persisted server-side from step 1 using an anonymous token in an HTTP-only cookie, never localStorage.

**Missing work.** New `drafts` table and endpoints. The legacy `/work/drafts*` endpoints are retired in SUB-005.

**Database changes.**
```
drafts(
  id uuid pk, anon_token_hash text unique not null, user_id uuid null fk users,
  payload jsonb not null default '{}',   -- { description, category, answers, extraNotes, urgency, deadlineOption, deadlineUtc, termsAccepted }
  question_set_version int null, current_step smallint not null default 0,
  submitted_project_id uuid null, created_at, updated_at, expires_at
)
```
Index `(updated_at)` for cleanup.

**API 1: `POST /api/v1/drafts`** (Public; also accepts a session)
Request:
```json
{ "description": "I need a landing page for my bakery with online ordering", "category": "it-software" }
```
`category` is optional. Success `201` sets the cookie `ax_draft=<token>; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`:
```json
{ "id": "d_7c1…", "currentStep": 1, "payload": { "description": "I need a landing page…", "category": null }, "updatedAt": "2026-12-01T10:00:00Z" }
```

**API 2: `GET /api/v1/drafts/current`** (Public, cookie or session). Returns the newest unsubmitted draft for the cookie token or the logged-in user, for the resume banner (PRD §7.3). `200` with the draft object plus `attachments[]`, or `204` when none exists.

**API 3: `PATCH /api/v1/drafts/:id`** (Public, cookie must match the draft, or a session owning it)
Request (partial):
```json
{ "category": "design", "answers": { "designType": "Logo", "deliverableCount": 3 }, "urgency": "EXPRESS", "deadlineOption": "CUSTOM", "deadlineUtc": "2026-12-20T18:30:00Z", "currentStep": 3, "termsAccepted": true }
```
Success `200`: the full draft. Errors: 404 (token mismatch or not found); 400 field errors; 409 `{"message":"This draft has already been submitted","projectId":"…"}`.

**API 4: `DELETE /api/v1/drafts/:id`** returns `204` and deletes the draft and its files.

**Business logic.**
1. Token: 32 random bytes, base64url. Store the sha256 only. Bind to `user_id` if the caller has a session.
2. The description from the hero becomes `payload.description` (FR-MK-002). Never discard it.
3. When `category` changes: clear `answers` and any `yes_no_upload` files attached to category answers, and keep `description`, brief files, `urgency` and deadline (FR-SU-011).
4. PATCH validates **only the fields sent**. Full validation happens at submit (SUB-004). Answers are validated against the question schema for type and length, but `required` is not enforced until submit.
5. `deadlineUtc` must be in the future when set. `deadlineOption` `NONE` sets `deadlineUtc = null`. The quick options compute `deadlineUtc` server-side from "now" (H24 = now+24h, D2_3 = now+72h, WEEK = now+7d).
6. A logged-in user who has a cookie draft: on login, bind the cookie draft to the user (`user_id`) if it is unowned.
7. Cleanup job (FND-010) deletes drafts and their files 30 days after `updated_at` (FR-SU-012).

**Validations and edge cases.** Max payload size 64 KB. Rate limit `upload` and default policies. Concurrent PATCHes: last write wins, with `updatedAt` returned so the frontend can detect conflicts.

**Acceptance criteria.** A visitor can create a draft with no account, reload the page and resume it. Changing category clears answers only. Drafts untouched for 30 days are deleted with their files.

**Testing.** E2E anonymous flow with cookie jar. Cleanup job test with a fake clock. Category-change test.

---

## SUB-003 · Draft attachments

| Field | Value |
|---|---|
| Module | Submission |
| Priority | **Critical** |
| Status | Partially Implemented (`POST /work/attachments/upload` is authenticated and public-stored) |
| PRD reference | §8.3 common fields, §18.2 `POST /api/drafts/:id/attachments`, FR-SU-004/005/006 |
| Frontend | AX `pages/create-work/CreateWorkFlow.tsx:246` (`uploadAttachment`), `services/workService.ts` (`AttachmentUploadResult`) |
| Dependencies | SUB-002, FND-004 |

**API.**
- `POST /api/v1/drafts/:id/attachments` (Public with draft cookie; multipart `file`; optional `field` query param = question key for `yes_no_upload` fields). Returns `201` with the FND-004 upload object.
- `GET /api/v1/drafts/:id/attachments` returns `200 [ …upload objects… ]`.
- `DELETE /api/v1/drafts/:id/attachments/:fileId` returns `204`.
- `GET /api/v1/drafts/:id/attachments/:fileId` returns `200 { url, expiresAt }` (signed, owner only).

**Business logic.** Enforce from config: ≤8 files per draft, ≤25MB each, ≤100MB total, MIME allowlist plus magic bytes. The scan runs asynchronously. Files stay `pending` until clean. At submit, files are re-linked from `draft_id` to `project_id` (kind `BRIEF`), not copied.

**Errors.** 400 `{"fieldErrors":{"file":["Maximum 8 files"]}}`; 400 for type not allowed; 413 for file too large; 404 for draft not owned; 409 for draft already submitted.

**Acceptance criteria.** Limits are enforced server-side regardless of the client. Files are never publicly reachable. Deleting the draft deletes its files.

**Testing.** E2E per limit. Infected-file test (FND-004 stub).

---

## SUB-004 · Draft submission: account details, OTP verification and project creation

| Field | Value |
|---|---|
| Module | Submission |
| Priority | **Critical** |
| Status | Partially Implemented (`POST /work/requests` and `/work/requests/quick` create projects without PRD rules) |
| PRD reference | §6.1 steps 4 to 6, §8.5, §8.6, §8.7, §8.8, §18.2 `POST /api/drafts/:id/submit`, FR-SU-001/007/008/009/010, BR-026/027, AC-12, AC-13, §16.2 (task submitted notification), §13.3 (system message "Task submitted") |
| Frontend | AX `components/modals/QuickCreateModal.tsx` (step 3 account creation; currently sends a password), `pages/create-work/CreateWorkFlow.tsx` step 6, `pages/RequestSubmittedPage.tsx` |
| Dependencies | SUB-001, SUB-002, SUB-003, AUTH-001, AUTH-002, PRJ-001, NT-001, CH-002 |

**Description.** The submission ends with "Where should we send your quote?" (name, email, WhatsApp, DOB, segment, business name, source), then the email OTP. On success the account is created, the draft becomes a project in `AWAITING_QUOTE`, notifications fire and the project enters the QQD quote queue. An authenticated client skips the account step.

**API flow (two calls for a guest, one for a logged-in client).**

**Step A: `POST /api/v1/drafts/:id/contact`** (Public, draft cookie)
Request:
```json
{
  "fullName": "Jane Doe", "email": "jane@acme.com",
  "whatsappE164": "+447700900123", "notOnWhatsapp": false, "phoneE164": null,
  "dateOfBirth": "1990-06-14", "segment": "BUSINESS", "businessName": "Acme Bakery Ltd",
  "acquisitionSource": "Google", "acquisitionOther": null,
  "currency": "GBP", "timezone": "Europe/London", "referralCode": "AX-9K2LQ1", "deviceFingerprint": "fp_…"
}
```
Behaviour: validates everything, runs the age gate and the cross-surface identity check, stores the contact payload on the draft (encrypted jsonb column `contact_encrypted`), and sends the OTP (purpose `REGISTER`, surface `assignx`). Success `200`:
```json
{ "otpSent": true, "email": "jane@acme.com", "resendAvailableInSeconds": 60, "expiresInSeconds": 600 }
```
Errors: 400 field errors (name 2 to 80, E.164, DOB required, businessName required when segment is BUSINESS or AGENCY); 400 `{"code":"UNDER_18","message":"You must be 18 or over to use AssignX."}`; 409 `{"code":"CROSS_SURFACE","message":"This email is already registered on our expert platform. Please use a different email, or contact support if you think this is a mistake.","supportUrl":"https://assignx.com/contact"}`; 409 `{"code":"ACCOUNT_EXISTS","message":"You already have an AssignX account. Sign in to continue."}` (the draft stays bound to the cookie, and after login it attaches to the user); 422 `{"code":"DRAFT_INCOMPLETE","fieldErrors":{…}}` when the draft fails full validation; 429.

**Step B: `POST /api/v1/drafts/:id/submit`** (Public with draft cookie **or** Session). Header `Idempotency-Key: <uuid>` is required.
Guest request:
```json
{ "otp": "482913" }
```
Logged-in client request: `{}` (no OTP; the client's own account is used).
Success `201` (session cookie set for a guest):
```json
{
  "project": { "id": "p_9a…", "code": "AX-000123", "title": "Landing page for my bakery…", "status": "awaiting_quote", "statusLabel": "Preparing your quote", "category": "it-software", "urgency": "EXPRESS", "deadlineUtc": "2026-12-20T18:30:00Z", "createdAt": "2026-12-01T10:05:00Z" },
  "accountCreated": true,
  "redirect": "/projects/p_9a…"
}
```
Errors: 400 `{"code":"OTP_INVALID","attemptsRemaining":2}`; 400 `OTP_EXPIRED`; 423 `OTP_LOCKED`; 400 `{"message":"Idempotency-Key header is required"}`; 409 `{"code":"ALREADY_SUBMITTED","projectId":"…"}`; 422 `DRAFT_INCOMPLETE` (terms not accepted or required answers missing); 403 for a non-CLIENT session (a doer or staff member cannot submit, PRD §4.2 "Submit a task").

**Business logic (submit, single DB transaction).**
1. Idempotency: if a project already exists with this `Idempotency-Key` for this draft or user, return it with `200` (FR-SU-010). Store the key on the project (`idempotency_key` unique).
2. Full validation of the draft against question-set version `n`: required common fields, required category answers, description 30 to 3000 (Something Else: details ≥ 50), extra notes ≤1000, `urgency` set, `termsAccepted === true` (FR-SU-009). Files must be `clean`, otherwise 422 `{"code":"FILES_PENDING"}`.
3. Guest: verify the OTP (AUTH-001 logic), then create `users` (role CLIENT, `date_of_birth`, `phone_e164` = whatsapp or phone, `whatsapp_e164`) and `client_profiles` (`segment`, `business_name`, `currency`, `acquisition_source`, `whatsapp_opt_in = !notOnWhatsapp`, `referral_code`, `referred_by` via CR-002). Record `terms_acceptances` for AssignX Terms **and** Refund Policy with versions and IP. Catch P2002 and map to 409 codes.
4. Create the `projects` row: `status AWAITING_QUOTE`, `code` from the sequence, `title` = first 80 chars of the description at a word boundary, `category`, `category_answers` (with `questionSetVersion`), `urgency`, `deadline_utc`, `quote_currency = client currency`, `client_id`.
5. Re-link draft attachments to the project (`kind BRIEF`, `uploaded_by_role CLIENT`). Mark `drafts.submitted_project_id`.
6. Through PRJ-001: write a `project_events` row `SUBMITTED`. Post the system message "Task submitted" in the client channel (CH-002). Queue the QQD quote-queue SLA timer (30 min; OPS-001).
7. After commit: dispatch notifications (NT-001) `task_submitted` to the client (in-app, email, WhatsApp) and the QQD queue alert (in-app to QQD users). Create the session cookie (AUTH-003) for a guest.
8. Audit `USER_REGISTERED` (guest) and `PROJECT_SUBMITTED`.

**Validations and edge cases.**
- A guest whose email became registered between step A and step B gets 409 `ACCOUNT_EXISTS`.
- Changing the email after step A requires calling step A again (a new OTP).
- The draft's `contact_encrypted` is wiped after submit.
- A suspended client (AX-005 "suspend client: cannot submit new tasks") gets 403 `{"code":"ACCOUNT_SUSPENDED"}`.

**Acceptance criteria.** The golden path steps 1 to 6 (PRD §6.1) work end to end. A double submit with the same key creates one project. The project appears in the QQD quote queue (PRT-001). AC-12 and AC-13 pass on this path.

**Testing.** E2E guest happy path. Logged-in path. Every error code. An idempotency race (two parallel submits) yields one project. Notification dispatch is asserted with the mock channel.

---

## SUB-005 · Retire legacy `/work/*` endpoints and milestone, phase and budget data

| Field | Value |
|---|---|
| Module | Submission |
| Priority | High |
| Status | Not Started |
| PRD reference | §2.1, §8, FR-MK-004, BR-003, BR-026/027 (bypasses), §25.5 change control |
| Frontend | AX `services/workService.ts` (all methods), `context/AppContext.tsx` (`createWorkRequest`), `components/modals/QuickCreateModal.tsx`, `pages/create-work/CreateWorkFlow.tsx`, `pages/RequestSubmittedPage.tsx` |
| Dependencies | SUB-001 to SUB-004, PRJ-002, PRJ-003, plus the AssignX frontend migration |

**Description.** `POST /work/requests/quick` creates accounts with a password, no OTP, no age gate and no phone cross-surface check. `POST /work/requests` and the drafts endpoints build milestone, phase and budget structures that the PRD does not have, and auto-assign a named supervisor. `GET /work/templates` publishes budgets.

**Missing work.**
1. **Immediately (security):** make `POST /work/requests/quick` return `410 Gone` with `{"message":"Use /api/v1/drafts"}` in non-development environments, or apply the full AUTH-002 checks (DOB, phone, OTP) if the frontend cannot switch yet. The product owner decides which. Default: 410.
2. After the AX frontend moves to `/drafts` and `/projects`: remove `WorkController`, `WorkService`, the `work/dto/*` files and `GET /work/templates`, and alias `GET /work/categories` to SUB-001 until removed.
3. Remove `pickSupervisorForCategory` and every supervisor auto-assignment.

**Acceptance criteria.** No endpoint can create a CLIENT without OTP and an age gate. No endpoint returns budgets or supervisor cards.

**Testing.** Removal of `work.service.spec.ts` and `work.controller.spec.ts`. An e2e test that the legacy quick-create returns 410.

---

# Module: Client Project Lifecycle (PRJ)

## PRJ-001 · Project state machine and transition service

| Field | Value |
|---|---|
| Module | Projects |
| Priority | **Critical** |
| Status | Needs Verification (PRD's transition table is referenced but absent) |
| PRD reference | §5.1 system map, §5.2 queue ownership, §6.1, §6.6, §6.8, §9.3, §9.4, FR-PR-003, BR-005/006/009/011, §18.7 (422) |
| Frontend | AX `services/workService.ts` `mapStatusToFrontend`; DL `lib/status.ts` (`bucketStatuses`) |
| Dependencies | DM-001, FND-005 |

**Description.** All status changes go through one service that enforces a transition table, writes the event history, writes the audit row and triggers side effects (system messages, notifications, queue timers, socket events).

**Transition table (derived from PRD §5.1, §6, §9.3, §14.6; confirm with product, see Needs Verification):**

| From | To | Trigger / actor | Guard |
|---|---|---|---|
| `AWAITING_QUOTE` | `AWAITING_PAYMENT` | QQD sets a quote (QT-001) | quote valid, expiry not past |
| `AWAITING_QUOTE` | `CANCELLED` | Client cancel (PRJ-004) or QQD cancel with reason | |
| `AWAITING_PAYMENT` | `AWAITING_PAYMENT` | QQD updates the quote (quote version +1) | not paid |
| `AWAITING_PAYMENT` | `AWAITING_QUOTE` | Client requests a re-quote after expiry (PRJ-012) | quote expired |
| `AWAITING_PAYMENT` | `IN_PROGRESS` | **Only** the verified `payment.captured` webhook (PAY-002) | amount and currency match the order |
| `AWAITING_PAYMENT` | `CANCELLED` | Client cancel, or the auto-cancel job at expiry +24h (QT-003) | not paid |
| `IN_PROGRESS` | `IN_REVIEW` | Doer submits (DO-009), or the supervisor marks self-performed work ready | at least one accepted doer has submitted, or self-assigned |
| `IN_REVIEW` | `IN_PROGRESS` | Supervisor bounces the work back to the doer (PRT-008) | |
| `IN_REVIEW` | `DELIVERED` | Supervisor delivers (PRT-009) | QC complete, ≥1 deliverable |
| `DELIVERED` | `COMPLETED` | Client approves (PRJ-005) | |
| `DELIVERED` | `IN_PROGRESS` | Client requests a revision (PRJ-006) | revisions remaining, or a paid change request is paid |
| `IN_PROGRESS`, `IN_REVIEW`, `DELIVERED` | `CANCELLED` | QQD executes a refund (RF-001) | refund executed |
| `COMPLETED`, `CANCELLED` | none | terminal | |

The 14-day silent payout release does **not** change the client-side status (PRD §10.7: "client-side project stays unapproved"). It sets `payout_released_at` only.

**Missing work.**
1. `ProjectStateService.transition(tx, projectId, to, { actor, reason, meta })` loads the project `FOR UPDATE`, checks the table, updates status and timestamps (`paid_at`, `delivered_at`, `approved_at`, `cancelled_at` and `cancellation_reason`), increments `updated_at`, inserts `project_events`, writes the audit row and returns the event. An invalid transition throws `UnprocessableEntityException({ code: "INVALID_TRANSITION", message: "…" })` and the caller gets **422**.
2. An outbox table `domain_events` (written in the same transaction) consumed after commit by: CH-002 (system messages), NT-001 (notifications), PRJ-011 (socket push) and OPS-001 (queue timers). This avoids firing side effects for rolled-back transactions.
3. `project_events(id, project_id, type, from_status, to_status, actor_id null, actor_role, reason, meta jsonb, created_at)`. Index `(project_id, created_at)`. It drives the client timeline (PRJ-003) and the AdminX ledger (AX-003).
4. Client-facing status labels (PRD §9.2): `awaiting_quote` is "Preparing your quote", `awaiting_payment` is "Quote ready", `in_progress` is "In progress", `in_review` is "Final checks", `delivered` is "Ready for your approval", `completed` is "Completed" and `cancelled` is "Cancelled". They are returned by the client serialiser as `statusLabel`.

**Acceptance criteria.** Every row of the table is reachable only by its listed trigger. Any other change returns 422. A unit test enumerates all 49 (from, to) pairs. Rolled-back transitions emit no notification.

**Testing.** Exhaustive transition unit test. Concurrency test (two transitions racing; one wins, the other gets 409 or 422).

---

## PRJ-002 · Client project list and dashboard attention band

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | **Critical** |
| Status | Not Started (AX dashboard and My Work use mock data) |
| PRD reference | §9.2 (attention band, project card, list behaviour), §18.3 `GET /api/projects`, FR-PR-001, FR-PR-010, NFR-002 |
| Frontend | AX `pages/DashboardPage.tsx`, `pages/MyWorkPage.tsx`, `components/project/ProjectCard.tsx`, `components/project/ProjectRow.tsx`, `components/project/ActionRequiredCard.tsx`, `pages/CalendarPage.tsx` / `components/project/WorkCalendarView.tsx` (deadlines), `context/AppContext.tsx` (`projects` from `initialProjects`) |
| Dependencies | DM-001, PRJ-001, FND-002, FND-003 |

**API.** `GET /api/v1/projects` (Session, CLIENT only; other roles get 403)

Query parameters:

| Param | Type | Default | Notes |
|---|---|---|---|
| `filter` | `all \| awaiting_payment \| in_progress \| ready_for_approval \| completed \| cancelled` | `all` | `in_progress` covers `awaiting_quote`, `in_progress` and `in_review`. **Needs Verification:** PRD filter list omits awaiting_quote, so grouping it under in_progress is a proposal. |
| `q` | string ≤100 | | matches title (trigram ILIKE) or exact code |
| `page` | int ≥1 | 1 | |
| `pageSize` | int | 10 | max 50 |
| `deadlineFrom`, `deadlineTo` | ISO | | for the calendar view (AX `CalendarPage`) |

Success `200`:
```json
{
  "attention": { "quotesAwaitingPayment": 1, "deliveriesAwaitingApproval": 2 },
  "items": [
    {
      "id": "p_9a…", "code": "AX-000123", "title": "Landing page for my bakery with online ordering",
      "category": { "slug": "it-software", "name": "IT & Software" },
      "status": "awaiting_payment", "statusLabel": "Quote ready",
      "quote": { "amountMinor": 4500000, "currency": "INR" },
      "deadlineUtc": "2026-12-20T18:30:00Z",
      "updatedAt": "2026-12-01T11:00:00Z", "createdAt": "2026-12-01T10:05:00Z",
      "hasUnread": true,
      "quickAction": "pay_now",
      "actionRequired": true
    }
  ],
  "page": 1, "pageSize": 10, "total": 14
}
```
`quickAction` per status (PRD §9.2): `view | pay_now | review`. `quote` is null before quoting.

**Business logic.**
1. Scope `client_id = caller`. Exclude soft-deleted.
2. Default sort: action required first (`awaiting_payment` with an unexpired quote, and `delivered`), then `updated_at desc`.
3. `attention` counts are computed across all of the client's projects regardless of filter. The band is omitted by the frontend when both are 0.
4. `hasUnread`: any client-visible message in the client channel (state DELIVERED or APPROVED, sender ≠ client) newer than the client's `chat_reads.last_read_at` for the project (CH-004 provides `chat_reads`).
5. Serialise with `toClientProject` (FND-003). No supervisor, doer or margin.

**Errors.** 400 for an invalid filter or page; 401; 403 for non-client roles.

**Acceptance criteria.** Pagination of 10. Search by code returns an exact match. Action-required items sort first. Never returns another client's projects. P95 under 300ms at 500 projects (NFR-006).

**Testing.** E2E per filter. Sort-order test. A leak test is included in FND-003.

---

## PRJ-003 · Client project detail

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | **Critical** |
| Status | Partially Implemented (`GET /work/requests/:id` returns a raw project with supervisor PII and 403) |
| PRD reference | §9.3 left pane by status, §9.4, §18.3 `GET /api/projects/:id`, FR-PR-001/002/006/010/012, BR-002/004/020, AC-14 |
| Frontend | AX `pages/project-detail/ProjectDetailPage.tsx`, `tabs/OverviewTab.tsx`, `tabs/ProgressTab.tsx`, `tabs/DeliverablesTab.tsx`, `tabs/FilesTab.tsx`, `tabs/PaymentsTab.tsx`, `tabs/ActivityTab.tsx`, `pages/RequestSubmittedPage.tsx` (`getWorkRequest`) |
| Dependencies | DM-001, PRJ-001, FND-002, FND-003 |

**API.** `GET /api/v1/projects/:idOrCode` (Session, owner CLIENT). Not owned or missing returns 404 (identical body).

Success `200` (shape varies by status; fields that do not apply are `null`):
```json
{
  "id": "p_9a…", "code": "AX-000123", "title": "Landing page for my bakery…",
  "status": "awaiting_payment", "statusLabel": "Quote ready",
  "category": { "slug": "it-software", "name": "IT & Software", "liveProgress": "snapshots" },
  "brief": {
    "description": "I need a landing page…", "extraNotes": null,
    "answers": [ { "key": "workType", "label": "What kind of work", "value": "New website" } ],
    "urgency": "EXPRESS", "urgencyLabel": "Prioritised, faster turnaround",
    "deadlineUtc": "2026-12-20T18:30:00Z",
    "attachments": [ { "id": "f_1", "fileName": "menu.pdf", "sizeBytes": 82311, "mimeType": "application/pdf", "scanStatus": "clean" } ]
  },
  "quote": {
    "amountMinor": 4500000, "currency": "INR", "deliveryDurationHours": 96,
    "deliveryCommitmentUtc": null, "note": "Includes two design concepts.",
    "expiresAt": "2026-12-16T18:30:00Z", "expired": false, "version": 1,
    "credits": { "availableInrMinor": 50000, "maxApplicableMinor": 1350000, "maxApplicableCurrency": "INR" }
  },
  "payment": null,
  "progress": null,
  "delivery": null,
  "completion": null,
  "cancellation": null,
  "experts": [],
  "coordinatorLabel": "Coordinator",
  "allowedActions": ["pay", "cancel"],
  "revisions": { "used": 0, "free": 3, "remainingFree": 3 },
  "flags": { "used": 0, "max": 3 },
  "rating": null,
  "timeline": [ { "type": "submitted", "label": "Task submitted", "at": "2026-12-01T10:05:00Z" }, { "type": "quote_sent", "label": "A quote has been sent", "at": "2026-12-01T10:31:00Z" } ],
  "createdAt": "…", "updatedAt": "…"
}
```
Status-dependent blocks:
- `payment` (from `in_progress`): `{ "amountPaidMinor": 4500000, "currency": "INR", "creditsAppliedInrMinor": 0, "paidAt": "…", "invoice": { "id": "inv_1", "number": "AXI/2026-27/000041", "downloadable": true } }`
- `progress` (from `in_progress`): `{ "percent": 40, "label": "Drafting section 2", "updatedAt": "…", "mechanism": "viewer" | "snapshots", "snapshots": [ { "id": "s_1", "note": "Homepage hero draft", "image": { "fileId": "f_9" }, "postedAt": "…" } ] }`
- `delivery` (from `delivered`): `{ "deliveredAt": "…", "note": "Final files attached", "deliverables": [ { "id": "f_20", "fileName": "site.zip", "sizeBytes": 1200000, "downloadable": false, "previewable": true } ], "qualityReport": { "id": "f_21", "fileName": "originality-report.pdf" } }`. `downloadable` stays false until approval (FR-PR-007).
- `completion` (from `completed`): `{ "approvedAt": "…", "ratingGiven": false }`.
- `cancellation`: `{ "cancelledAt": "…", "reason": "client_cancelled", "refund": { "status": "initiated|completed", "amountMinor": 4410000, "currency": "INR" } | null }`.
- `experts` (after acceptance): `[ { "label": "Development Expert" } ]` only. No names or codes.
- `allowedActions`, computed server-side: `pay, cancel, request_requote, approve, request_revision, request_change (paid), flag, rate, contact_support`. **`cancel` is never present once `paid_at` is set** (PRD §9.3 RULE). The frontend must not render the control.

**Business logic.**
1. Resolve through `ProjectAccessService` (FND-002), audience client.
2. `quote.credits.maxApplicableMinor` = floor(30% of the quote, in quote currency), capped by available credits converted at the quote FX rate (PAY-001 owns the formula; reuse it).
3. `quote.deliveryCommitmentUtc` is null until payment, then `paid_at + delivery_duration_hours` (the client-facing delivery commitment date, PRD §9.3 "In progress").
4. `timeline` is built from `project_events` mapped to the §13.3 system-message copy. Never include assignment mechanics, doer names or payout.
5. Never expose a workspace URL, supervisor id or doer id (BR-020, BR-004).

**Errors.** 404; 401; 403 for a non-client role (staff use the portal endpoint PRT-001).

**Acceptance criteria.** AC-14 (identical 404). Each status renders the fields from PRD §9.3. The cancel action is absent after payment. The leak test passes.

**Testing.** Per-status snapshot tests. 404 parity test.

---

## PRJ-004 · Client cancellation before payment

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §9.3 Cancellation, §18.3 `POST /api/projects/:id/cancel`, FR-PR-004, BR-009, AC-11, §13.3 "This task was cancelled" |
| Frontend | AX `pages/project-detail/tabs/OverviewTab.tsx` (left pane; cancel link must be added per PRD) |
| Dependencies | PRJ-001, CH-002, NT-001 |

**API.** `POST /api/v1/projects/:id/cancel` (Session, owner CLIENT)
Request `{ "reason": "Found another solution" }` (optional, ≤500).
Success `200`: `{ "id": "p_9a…", "status": "cancelled", "statusLabel": "Cancelled", "cancelledAt": "…" }`.
Errors: 404; **422** `{"code":"CANCEL_NOT_ALLOWED","message":"This task can no longer be cancelled here. Please contact Support."}` when `paid_at` is set or status is not `awaiting_quote` or `awaiting_payment` (AC-11 expects 422); 409 if a payment order is in flight (`razorpay_order_id` with an attempt in the last 15 min). In that case the frontend asks the client to retry later, which prevents a capture after a cancel.

**Business logic.** Transition to `CANCELLED` with `cancellation_reason = CLIENT_CANCELLED`. Remove it from all queues (OPS-001 timers cancelled). System message "This task was cancelled". Notify QQD in-app if the project was assigned to a QQD for quoting. Audit `PROJECT_CANCELLED`. A capture webhook arriving for a cancelled project triggers an automatic full refund plus an ops alert (handled in PAY-002).

**Acceptance criteria.** Works in both pre-payment statuses. Any paid project returns 422 regardless of client tampering.

**Testing.** E2E for both statuses. 422 for paid. A race test with the payment webhook.

---

## PRJ-005 · Delivery approval

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | **Critical** |
| Status | Not Started (AX approve-milestone is local state only) |
| PRD reference | §6.1 steps 23 and 25, §9.4, §18.3 `POST /api/projects/:id/approve`, FR-PR-007, BR-007, BR-011, AC-15, AC-28, §13.3 "You approved this delivery. Project complete." |
| Frontend | AX `components/modals/ApproveMilestoneModal.tsx`, `context/AppContext.tsx` (`approveMilestone`), `pages/project-detail/tabs/DeliverablesTab.tsx` |
| Dependencies | PRJ-001, PRJ-009, PO-001, PO-004, CR-002, DO-011, DO-012, NT-001 |

**API.** `POST /api/v1/projects/:id/approve` (Session, owner CLIENT). Header `Idempotency-Key` is optional.
Request `{ "confirm": true }`.
Success `200`:
```json
{ "id": "p_9a…", "status": "completed", "statusLabel": "Completed", "approvedAt": "…", "redirect": "/projects/p_9a…/deliverables", "ratingPrompt": { "coordinator": true, "experts": [ { "label": "Development Expert", "ref": "e1" } ] } }
```
`ref` is an opaque per-project expert reference used by PRJ-008. It is not a doer id.
Errors: 404; 422 `{"code":"INVALID_TRANSITION"}` if not `delivered`; 409 if already completed (idempotent repeat returns 200 with the same body when the same key is sent); 400 when `confirm` is not true.

**Business logic (transaction).**
1. Transition `DELIVERED` to `COMPLETED`, set `approved_at`.
2. Set `client_visible = true` on every attachment of kind `DELIVERABLE` and `QUALITY_REPORT` for the project.
3. For each `project_doers` row with status ACCEPTED: set status COMPLETED, move the doer amount from pending to available (PO-004), and create a `payouts` row `QUEUED` (gross = `payout_amount_inr`) in the QQD disbursement queue (SLA 24h).
4. Decrement each doer's `active_project_count`. Increment `projects_completed`. Enqueue `level-recalc` (DO-011).
5. Trigger referral evaluation: first approved project for the client (CR-002) and for each doer (DO-012).
6. Chat: the client channel becomes read-only (status COMPLETED is already read-only in `ChatAccessService`). System message "You approved this delivery. Project complete."
7. Notifications: client `completed` (email with invoice), doer `project_approved`, QQD disbursement queue entry.
8. Audit `PROJECT_APPROVED`.

**Validations.** Irreversible: no undo endpoint exists (BR-011).

**Acceptance criteria.** AC-15 (the payout row is created on approval, not on delivery). AC-28 (downloads are available immediately after approval). Ratings are prompted.

**Testing.** E2E multi-doer approval creates N payout rows. Idempotency. Deliverable visibility before and after.

---

## PRJ-006 · Revision requests and paid change requests

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | **Critical** (P0) |
| Status | Not Started (AX `RequestChangesModal` is local only) |
| PRD reference | §9.4 Revision table, §18.3 `POST /api/projects/:id/revision`, FR-PR-009, BR-012, AC-21, §13.3 "Revision requested", §16.3 (doer: revision requested) |
| Frontend | AX `components/modals/RequestChangesModal.tsx`, `context/AppContext.tsx` (`requestChanges`); DL `features/work/WorkbenchPage.tsx` (`revisionReason`, `revisionCount`) |
| Dependencies | PRJ-001, FND-004, QT-001, PAY-001, NT-001, CH-002 |

**API 1.** `POST /api/v1/projects/:id/revision` (Session, owner CLIENT)
Request:
```json
{ "details": "Please change the hero colour to brand green and tighten the copy.", "attachmentIds": ["f_31"] }
```
`attachmentIds` come from `POST /api/v1/projects/:id/revision-attachments` (multipart, same limits, kind `REVISION`).
Success `200`: `{ "status": "in_progress", "revisions": { "used": 1, "free": 3, "remainingFree": 2 } }`.
Errors: 400 (`details` < 20 chars); 404; 422 `INVALID_TRANSITION` (not delivered); 422 `{"code":"REVISIONS_EXHAUSTED","message":"Further changes are quoted separately.","next":"request_change"}` when 3 free revisions are used (AC-21).

**API 2 (paid change, beyond 3).** `POST /api/v1/projects/:id/change-requests` (Session, owner CLIENT)
Request `{ "details": "Add a second landing page variant", "attachmentIds": [] }`.
Success `201`: `{ "changeRequestId": "cr_1", "status": "awaiting_quote", "message": "Your coordinator will price this change." }`.

**Database changes.** `revision_requests(id, project_id, number int, details text, created_at, created_by)` and `change_requests(id, project_id, details, status enum AWAITING_QUOTE|QUOTED|PAID|CANCELLED, quote_amount_minor, quote_currency, quote_set_by, razorpay_order_id, paid_at, created_at)`. **Needs Verification:** the PRD says "raises a request the coordinator prices individually. Paid before work resumes" but does not say whether a change request reuses the project's single payment fields. This design keeps it a separate priced sub-order with its own invoice (PAY-003) and leaves the project in `DELIVERED` until paid. On payment (webhook) it transitions `DELIVERED` to `IN_PROGRESS`.

**Business logic (revision).** Transition `DELIVERED` to `IN_PROGRESS`. Increment `revision_count`. Set `client_visible=false` again on deliverables, since a new delivery will supersede them. Post the revision details as a client message in the client channel **and** a system message "Revision requested". Notify the supervisor (in-app) and each accepted doer (in-app, email, push, through Dolancer `revision_requested`). Re-open the doer assignment: `project_doers.status` stays ACCEPTED, and the doer project view shows `revisionReason`/`revisionCount`. Restart the progress SLA.

**Acceptance criteria.** The 4th request returns `REVISIONS_EXHAUSTED`. A paid change request appears in the QQD quote queue and, when paid, resumes work.

**Testing.** E2E 3 revisions then exhaustion. The change request payment path with a webhook stub.

---

## PRJ-007 · Client flags and escalation

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | High (P1) |
| Status | Not Started |
| PRD reference | §6.5 Flow E, §9.3 Flagging, §11.3 (third flag creates a ticket), §18.3 `POST /api/projects/:id/flag`, FR-PR-008, BR-013, AC-22, §13.3 "This project has been escalated", §16.2 "Flag acknowledged" |
| Frontend | AX `pages/project-detail/ProjectDetailPage.tsx` (no flag UI yet; "Something wrong?" link per PRD) |
| Dependencies | PRJ-001, SUP-001, NT-001, CH-002, PRT-012 |

**API.** `POST /api/v1/projects/:id/flag` (Session, owner CLIENT)
Request:
```json
{ "reason": "taking_too_long", "detail": "No visible progress for three days on the homepage design." }
```
`reason` is one of `taking_too_long | quality_concern | communication | not_what_i_asked | other` (PRD §9.3 client list; maps to internal `delay | quality | communication | scope_mismatch | other` per §6.5).
Success `201`:
```json
{ "flagNumber": 1, "flags": { "used": 1, "max": 3 }, "message": "Your project has been escalated. Someone will respond within 2 hours.", "supportRoute": null }
```
On the 3rd flag the response adds `"ticket": { "reference": "SUP-000123" }`. Once 3 are used, `allowedActions` replaces `flag` with `contact_support`.
Errors: 400 (`detail` < 20); 404; 422 `{"code":"FLAG_NOT_ALLOWED"}` unless status is `in_progress`, `in_review` or `delivered`; 422 `{"code":"FLAGS_EXHAUSTED","supportUrl":"/support"}` on a 4th attempt (AC-22).

**Database changes.** `flags(id, project_id, number smallint, reason enum, detail text, raised_at, responded_at null, response_due_at, plan_posted_at null, resolved_at null)` with unique `(project_id, number)`.

**Business logic.**
1. In a transaction with `FOR UPDATE`: reject if `flag_count >= 3`, then increment.
2. Flag 1: mark the project priority in the supervisor queue, `response_due_at = now + 2h`, and notify the supervisor (in-app, push).
3. Flag 2: additionally notify the supervisor lead. **Needs Verification:** the PRD has no "supervisor lead" role, so QQD users are notified. Require a written plan in the client thread (tracked by `plan_posted_at`, set when the supervisor posts a message tagged `flag_plan` through PRT-012).
4. Flag 3: additionally create a Support ticket (category by reason: delay to `DELAY_COMPLAINT`, quality to `QUALITY_COMPLAINT`, others to `GENERAL`; priority HIGH; linked project and user) and escalate to QQD.
5. System message "This project has been escalated". Notify the client (`flag_acknowledged`: in-app, WhatsApp, push).
6. Audit `PROJECT_FLAGGED`.

**Acceptance criteria.** AC-22. The 2-hour response SLA is tracked and alerts through OPS-001.

**Testing.** E2E flags 1 to 4. Ticket auto-creation on the 3rd.

---

## PRJ-008 · Ratings (coordinator and each expert)

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | High |
| Status | Not Started |
| PRD reference | §3.1 Ratings, §6.1 step 24, §9.4 step 5, §10.10, §18.3 `POST /api/projects/:id/rate`, §17.8 `ratings` |
| Frontend | AX (no rating UI yet; DeliverablesTab and completion page per PRD) |
| Dependencies | PRJ-005, DO-011 |

**API.** `POST /api/v1/projects/:id/rate` (Session, owner CLIENT)
Request:
```json
{ "coordinator": { "stars": 5, "comment": "Very responsive" }, "experts": [ { "ref": "e1", "stars": 4, "comment": null } ] }
```
Either part may be omitted (skippable). Stars are integers 1 to 5. Comments ≤1000.
Success `201`: `{ "rated": true }`.
Errors: 400; 404; 422 `{"code":"NOT_COMPLETED"}` unless status is `completed`; 409 `{"code":"ALREADY_RATED"}` (one rating per subject per project); 400 for an unknown `ref`.

**Database changes.** `ratings(id, project_id, rater_id, rater_role enum CLIENT|SUPERVISOR, subject_type enum SUPERVISOR|DOER, subject_id uuid, stars smallint check 1..5, comment text, dimension enum OVERALL|QUALITY|TIMELINESS|COMMUNICATION default OVERALL, created_at)` with unique `(project_id, rater_id, subject_type, subject_id, dimension)`.

**Business logic.** Resolve `ref` to the `project_doers.doer_id` server-side. The coordinator rating applies to `projects.supervisor_id`, or to the QQD if no supervisor was assigned (**Needs Verification**). Recompute `doer_profiles.average_rating` (mean of all client OVERALL ratings plus supervisor ratings across dimensions; **Needs Verification** on weighting, since the PRD only says both feed the average) and `staff_profiles.average_rating`. Enqueue `level-recalc`.

**Acceptance criteria.** The doer's average updates. The client never sees the doer identity. A repeat rating returns 409.

**Testing.** E2E. Average calculation unit test.

---

## PRJ-009 · Project files: brief and deliverable downloads with approval gating

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §9.3, §9.4, §18.3 `GET /api/projects/:id/files/:fileId`, FR-PR-007, FR-SU-006, NFR-015, AC-28 |
| Frontend | AX `pages/project-detail/tabs/FilesTab.tsx`, `tabs/DeliverablesTab.tsx`, `components/modals/DeliverablePreviewModal.tsx` |
| Dependencies | FND-004, PRJ-003 |

**API 1.** `GET /api/v1/projects/:id/files` (Session, owner CLIENT)
```json
{ "brief": [ { "id": "f_1", "fileName": "menu.pdf", "sizeBytes": 82311, "mimeType": "application/pdf", "uploadedBy": "you", "createdAt": "…" } ],
  "snapshots": [ { "id": "f_9", "fileName": "hero.png", "postedAt": "…" } ],
  "deliverables": [ { "id": "f_20", "fileName": "site.zip", "sizeBytes": 1200000, "downloadable": false, "previewable": true } ],
  "qualityReports": [ { "id": "f_21", "fileName": "originality-report.pdf", "downloadable": false } ] }
```
`uploadedBy` is only `you | coordinator`. It never names a doer.

**API 2.** `GET /api/v1/projects/:id/files/:fileId` (Session, owner CLIENT) returns `{ "url": "…signed…", "expiresAt": "…" }`.
**API 3.** `GET /api/v1/projects/:id/files/:fileId/preview` (Session, owner CLIENT) returns a signed inline URL for previewable deliverables while `delivered` (PRD §9.4 step 1: "The full deliverable is visible"). **Needs Verification:** PRD §9.4 says the full deliverable is visible for review while FR-PR-007 gates *downloads*. This design allows inline preview (`Content-Disposition: inline`, images and PDFs only) and blocks download until approval.

**Business logic.** Deliverables and quality reports: download allowed only when `client_visible = true` (set at approval). Otherwise 403 `{"code":"AWAITING_APPROVAL","message":"Approve the delivery to download your files."}`. **Needs Verification:** whether this should be 403 or 404; recommend 403 because the client owns the project. Chat attachments are excluded here and stay in the chat endpoints. INTERNAL file kinds (doer working files, if any) are never listed.

**Acceptance criteria.** AC-28. URLs expire within 15 minutes.

**Testing.** E2E before and after approval.

---

## PRJ-010 · Live progress for clients: progress, snapshots and the in-app viewer

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | High |
| Status | Needs Verification (workspace provider for the viewer) |
| PRD reference | §9.3 Live progress (RULE and DEV), §18.3 `GET /api/projects/:id/viewer`, FR-PR-005, FR-PR-006, BR-019, BR-020, AC-03 (viewer has no authorship metadata) |
| Frontend | AX `pages/project-detail/tabs/ProgressTab.tsx`, `components/common/ProgressBar.tsx` |
| Dependencies | PRT-006, PRT-007, FND-003 |

**API 1.** Progress and snapshots are included in PRJ-003 (`progress` block).

**API 2.** `GET /api/v1/projects/:id/viewer` (Session, owner CLIENT; only categories with `liveProgress = viewer`, and status `in_progress` or `in_review`)
Success `200`:
```json
{ "html": "<h1>Bakery landing page copy</h1><p>…</p>", "fetchedAt": "2026-12-01T12:00:00Z", "stale": false }
```
Errors: 404; 422 `{"code":"VIEWER_NOT_AVAILABLE"}` (wrong category or status); 503 `{"code":"VIEWER_TEMPORARILY_UNAVAILABLE"}` when the workspace fetch fails (the client sees the last cached copy if any, with `stale: true`).

**Business logic.**
1. Server-side fetch of the working document through the company workspace credential (provider **Needs Verification**, for example the Google Docs API export as HTML).
2. Sanitise with an allowlist HTML sanitiser: keep headings, paragraphs, lists, tables, emphasis, links (`rel="noopener nofollow"`) and images re-hosted through signed URLs. **Strip** comments, suggestions, revision marks, author names, user mentions, collaborator avatars, document metadata, `data-*` attributes and inline styles that carry identity.
3. Cache per project for 5 min (the PRD says "refreshed periodically"). Never return or log the workspace URL.
4. Never proxy the workspace UI.

**Acceptance criteria.** The response never contains the workspace URL or any author or collaborator string (fixture test with a document containing comments and suggestions). AC-03 viewer clause.

**Testing.** Sanitiser unit tests with adversarial HTML. Provider adapter contract test.

---

## PRJ-011 · Real-time project status events

| Field | Value |
|---|---|
| Module | Projects / Real-time |
| Priority | Medium (P1) |
| Status | Partially Implemented (Socket.IO `/chat` gateway carries chat only) |
| PRD reference | §9.2 Real-time, §18.3 `WS /ws/projects/:id`, FR-PR-011 |
| Frontend | AX (no socket client yet); DL `lib/realtime.ts` |
| Dependencies | PRJ-001 (outbox), CH-005 (multi-instance) |

**Missing work.** Reuse the `/chat` Socket.IO namespace (or add `/projects`) with a room `u:{userId}` for per-user events and `p:{projectId}:{audience}` rooms. On each `domain_events` row, emit audience-serialised payloads:
- Client: `project:updated { id, status, statusLabel, updatedAt, allowedActions }`, `project:unread { id, hasUnread }`.
- Doer: `offer:new`, `offer:withdrawn`, `offer:expired`, `doer-project:updated { id, status }`.
- Staff: `queue:changed { queue, projectId }`.

Never include INTERNAL fields (FND-003 serialisers). Clients join automatically on connect (their own `u:` room), and a dashboard subscribes without joining each project.

**Acceptance criteria.** A status change appears on the client dashboard without refresh within 2 s.

**Testing.** Socket integration test.

---

## PRJ-012 · Re-quote request after quote expiry

| Field | Value |
|---|---|
| Module | Projects (client) |
| Priority | High |
| Status | Not Started |
| PRD reference | §6.8 Flow H steps 5 and 7, §9.3 (expiry line) |
| Frontend | AX `pages/project-detail/tabs/OverviewTab.tsx` (quote block) |
| Dependencies | QT-001, QT-003, PRJ-001 |

**API.** `POST /api/v1/projects/:id/requote` (Session, owner CLIENT)
Request `{ "note": "Deadline moved to 5 January", "deadlineUtc": "2027-01-05T12:00:00Z" }` (both optional; the deadline must be in the future).
Success `200`: `{ "status": "awaiting_quote", "statusLabel": "Preparing your quote" }`.
Errors: 404; 422 `{"code":"QUOTE_NOT_EXPIRED"}` unless the quote has expired, or status is `cancelled` with reason `QUOTE_EXPIRED` and within **Needs Verification** window (PRD: "the client may request a fresh quote at any time", so this design also allows it from `cancelled` when the reason is `QUOTE_EXPIRED`); 409 when paid.

**Business logic.** Transition to `AWAITING_QUOTE` (from AWAITING_PAYMENT expired, or CANCELLED(QUOTE_EXPIRED) using a dedicated transition row added to PRJ-001). Clear the quote fields (keep `quotes_history`). Re-enter the QQD quote queue. System message "Task submitted" is **not** reposted. Post a client message with the note if given.

**Acceptance criteria.** An expired quote can be re-requested. The project appears in the quote queue again.

**Testing.** E2E with the expiry job.

---

# Module: Quoting (QT)

## QT-001 · Set and update a quote (QQD)

| Field | Value |
|---|---|
| Module | Quoting / Portal QQD |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.1 steps 7 to 9, §6.8, §11.1 Quoting, §18.5 `POST /api/portal/projects/:id/quote`, §17.8 `quotes_history`, FR-SV-002, FR-SV-005, BR-008, AC-27, §13.3 "A quote has been sent" / "Your quote has been updated", §16.2 (quote ready / updated) |
| Frontend | None (Portal not built). Client side reads the quote through PRJ-003. |
| Dependencies | DM-001, PRJ-001, FND-002, FND-005, FND-011, NT-001, CH-002 |

**API.** `POST /api/v1/portal/projects/:id/quote` (Session, role **QQD** or ADMIN; capability `SET_QUOTE`)
Request:
```json
{
  "amountMinor": 4500000,
  "deliveryDurationHours": 96,
  "note": "Includes two design concepts and one round of copy edits.",
  "expectedDoerCostInrMinor": 1800000,
  "expectedVersion": 0
}
```
The currency is not accepted from the body. It is fixed to `projects.quote_currency` (client locale at submission, PRD §11.1).
Success `200`:
```json
{
  "projectId": "p_9a…", "status": "awaiting_payment", "quoteVersion": 1,
  "quote": { "amountMinor": 4500000, "currency": "INR", "amountInrMinor": 4500000, "deliveryDurationHours": 96, "expiresAt": "2026-12-16T18:30:00Z", "note": "…" },
  "internal": { "expectedDoerCostInrMinor": 1800000, "projectedMarginInrMinor": 2700000 }
}
```
Errors: 400 field errors (amount > 0; duration 1 to 8760; note ≤500; expected cost ≥ 0); 403 for non-QQD (AC-16 pattern); 404; 409 `{"code":"VERSION_CONFLICT"}` when `expectedVersion` does not match (two QQDs quoting at once); 422 `{"code":"DEADLINE_NOT_ACHIEVABLE","message":"The deadline is not achievable with this delivery duration.","latestFeasibleDurationHours":40}` when `deadline_utc - duration <= now` (FR-SV-005, AC-27); 422 `INVALID_TRANSITION` when the status is not `awaiting_quote` or `awaiting_payment`, or when paid.

**Business logic (transaction).**
1. Load `FOR UPDATE`. Check status and `quote_version === expectedVersion`.
2. `quote_expires_at = deadline_utc - deliveryDurationHours` when a deadline exists, otherwise `null` (no expiry, PRD §6.8 step 2). Block if the result is ≤ now.
3. `quote_amount_inr_minor` = amount × the current indicative FX rate (FND-011) for margin projection. The authoritative INR value is recorded at capture (PAY-002).
4. Persist the quote fields, `qqd_id = caller` (the first quoter becomes the project's QQD), `expected_doer_cost_inr_minor`, and `margin_inr_minor` (projected = quote INR − expected cost; recomputed at capture and at payout).
5. Insert `quotes_history(project_id, version, amount_minor, currency, amount_inr_minor, delivery_duration_hours, note, expires_at, set_by, set_at)`.
6. First quote: transition `AWAITING_QUOTE` to `AWAITING_PAYMENT`, system message "A quote has been sent", notification `quote_ready` (in-app, email, WhatsApp, push). Re-quote: the status is unchanged, system message "Your quote has been updated", notification `quote_updated`. If a Razorpay order exists for the old version, mark it stale (PAY-001 creates a new one).
7. Schedule `quote-reminder` at expiry − 24h and `quote-expire` at expiry (QT-003). Cancel jobs for the previous version.
8. Audit `QUOTE_SET` / `QUOTE_UPDATED` (before and after amounts). `expected_doer_cost` is INTERNAL and never appears in client serialisers, logs or notifications (PRD §11.1 RULE).
9. The rate reference is **never** used to pre-fill the amount (FR-SV-006).

**Extra endpoint (QQD clarification and decline).** `POST /api/v1/portal/projects/:id/cancel` (QQD) with `{ "reason": "out_of_scope_academic", "clientMessage": "…" }`. It transitions to `CANCELLED` with `SUPPORT_CANCELLED` before payment only (BR-038: academic work must be declined). Clarification messages before quoting use the existing chat endpoint (QQD posts as Coordinator).

**Acceptance criteria.** AC-27. Only QQD or Admin can quote. The client sees the quote within one notification cycle. `quotes_history` holds every version.

**Testing.** Unit: expiry calculation including no-deadline and past cases. E2E: quote, re-quote, version conflict. Leak test: client responses never contain `expectedDoerCost`.

---

## QT-002 · Rate reference (advisory)

| Field | Value |
|---|---|
| Module | Quoting |
| Priority | Medium (P1) |
| Status | Not Started |
| PRD reference | §11.1 Rate reference (DEV), §12.1 Configuration, §18.5 `GET /api/portal/rate-reference`, FR-SV-006, §4.2 (Edit rate reference: Admin only) |
| Frontend | None |
| Dependencies | FND-006, AX-006 |

**API.** `GET /api/v1/portal/rate-reference?category=design&currency=GBP` (Session, QQD, ADMIN)
```json
{ "category": "design", "currency": "GBP", "rows": [ { "scopeBand": "Logo, single concept", "lowMinor": 15000, "typicalMinor": 25000, "highMinor": 40000 } ], "updatedAt": "…" }
```
Writes are through AX-006 (`PUT /admin/config/rateReference`, ADMIN only). Errors: 400 for an unknown category or currency; 403.

**Business logic.** Read-only guidance. Never returned on client or doer surfaces. Never auto-fills QT-001.

**Acceptance criteria.** QQD can read it. QQD cannot write it (403). The leak test confirms absence on the client surface.

**Testing.** E2E role checks.

---

## QT-003 · Quote expiry: reminder, expiry and auto-cancel jobs

| Field | Value |
|---|---|
| Module | Quoting / Jobs |
| Priority | High |
| Status | Not Started |
| PRD reference | §5.2 (Awaiting Payment: auto-cancel after expiry plus 24h), §6.8 Flow H, §16.2 "Quote expiring in 24h", AC-27 |
| Frontend | AX quote block (PRJ-003 `quote.expired`) |
| Dependencies | FND-010, QT-001, PRJ-001, NT-001 |

**Jobs.**
1. `quote-reminder` (runs at `quote_expires_at − 24h`): if still `awaiting_payment` and the quote version matches, send `quote_expiring` (in-app, email, WhatsApp, push).
2. `quote-expire` (at `quote_expires_at`): set `quote_expired_at`. Pay Now is disabled: PAY-001 rejects with 422 `QUOTE_EXPIRED`, and PRJ-003 returns `quote.expired: true` with `allowedActions` including `request_requote`. Write a `project_events` row `QUOTE_EXPIRED`.
3. `quote-autocancel` (at `quote_expires_at + 24h`): if still `awaiting_payment` and expired, transition to `CANCELLED` with reason `QUOTE_EXPIRED`, remove it from all queues, system message "This task was cancelled", and notify the client.

**Edge cases.** A webhook capture for an expired-but-not-cancelled quote is still honoured if the Razorpay order was created before expiry (a paid quote is never lost). After auto-cancel, a capture triggers an automatic refund and an ops alert (PAY-002). Jobs are idempotent on `(projectId, quoteVersion)`.

**Acceptance criteria.** With a fake clock, the 3 jobs fire at the right times and a re-quote cancels the stale jobs.

**Testing.** Job unit tests with a fake clock. E2E Flow H.

---

# Module: Payments and Invoicing (PAY)

## PAY-001 · Create a payment order (Razorpay) with credit redemption

| Field | Value |
|---|---|
| Module | Payments |
| Priority | **Critical** |
| Status | Not Started (AX `PayMilestoneModal` is local only) |
| PRD reference | §6.1 steps 10 and 11, §14.3, §15.1 (30% cap, FX conversion), §18.3 `POST /api/projects/:id/payment-intent`, FR-PY-001/002, FR-CR-003/004, BR-028, AC-10, AC-23, AC-25, §14.4 (business GSTIN captured at payment) |
| Frontend | AX `components/modals/PayMilestoneModal.tsx`, `context/AppContext.tsx` (`payMilestone`), `pages/CentralPaymentsPage.tsx` |
| Dependencies | QT-001, FND-011, CR-001, DM-001 |

**API.** `POST /api/v1/projects/:id/payment-intent` (Session, owner CLIENT). Header `Idempotency-Key` required.
Request:
```json
{ "applyCredits": true, "creditsInrMinor": 50000, "billing": { "gstin": "29ABCDE1234F1Z5", "businessName": "Acme Bakery Pvt Ltd", "address": "12 MG Road, Bengaluru", "state": "KA" } }
```
`creditsInrMinor` is optional (default: the maximum applicable). `billing` is optional, accepted only for BUSINESS and AGENCY segments, and used for the GST invoice.
Success `201`:
```json
{
  "razorpay": { "keyId": "rzp_live_xxx", "orderId": "order_Nx…", "amountMinor": 4450000, "currency": "INR", "name": "AssignX", "description": "AX-000123", "prefill": { "email": "jane@acme.com", "contact": "+447700900123" } },
  "breakdown": { "quoteMinor": 4500000, "creditsAppliedMinor": 50000, "creditsAppliedInrMinor": 50000, "payableMinor": 4450000, "currency": "INR" },
  "expiresAt": "2026-12-01T11:00:00Z"
}
```
Errors: 404; **409** `{"code":"ALREADY_PAID"}` when `paid_at` is set (AC-10); 422 `{"code":"QUOTE_EXPIRED"}`; 422 `INVALID_TRANSITION` when not `awaiting_payment`; 400 `{"code":"CREDITS_EXCEED_CAP","maxCreditsInrMinor":…}`; 400 `{"code":"INSUFFICIENT_CREDITS"}`; 400 for an invalid GSTIN (regex `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`); 502 `{"code":"PAYMENT_PROVIDER_UNAVAILABLE"}`.

**Business logic.**
1. Order parameters are computed server-side only (FR-PY-002). The body never carries an amount.
2. Credit cap: `maxCreditsQuoteMinor = floor(quote × capPct / 100)` with `capPct` from config (30). Convert credits from INR to the quote currency at the quote FX rate (FR-CR-003): `creditsQuoteMinor = floor(creditsInr / fxRate)`. Apply `min(requested, available, cap)`.
3. **Reserve** credits: insert a `credits_ledger` row `REDEEM_PENDING` tied to the order. Committed on capture (PAY-002) and released if the order expires unpaid (30 min job) or a new order supersedes it.
4. Create the Razorpay order (`amount = payable`, `currency`, `receipt = project code`, `notes = { projectId, quoteVersion }`). Store `razorpay_order_id` plus a `payment_orders` row (`id, project_id, order_id, quote_version, amount_minor, currency, credits_inr_minor, status CREATED|PAID|EXPIRED|SUPERSEDED, created_at`).
5. If a CREATED order for the same quote version and the same credit amount exists and is under 25 min old, return it (idempotent).
6. Edge case: credits covering the full payable amount cannot occur because of the 30% cap. Payable is always > 0.
7. Persist `billing` to `client_profiles.gstin`/`business_name` if supplied (with consent), and snapshot it on the order for invoicing.

**Database changes.** `payment_orders` as above. `credits_ledger` (CR-001).

**Acceptance criteria.** AC-10 (a second attempt on a paid project returns 409 and no order). AC-23 (credits never exceed 30%). AC-25 (a GBP quote produces a GBP order).

**Testing.** Unit: cap and FX math. E2E with the Razorpay sandbox mocked.

---

## PAY-002 · Razorpay payment webhook

| Field | Value |
|---|---|
| Module | Payments |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.1 step 12, §14.3, §18.6 `POST /api/webhooks/razorpay`, FR-PY-003/004/005/007, BR-005/006, NFR-017/051/052/055, AC-09, AC-25, §5.2 (enters the QQD assignment queue), §13.3 "Payment confirmed", §16.2 "Payment confirmed (with invoice)" |
| Frontend | None (server to server) |
| Dependencies | PAY-001, PAY-003, PRJ-001, FND-005, FND-010, NT-001, CR-002 |

**API.** `POST /api/v1/webhooks/razorpay` (Public; header `X-Razorpay-Signature`; raw body required).
Response: `200 {"ok":true}` once persisted (including duplicates). 400 on an invalid signature, with nothing processed. 500 only on an unexpected failure (Razorpay retries).

**Business logic.**
1. Enable `rawBody` for this route. Verify `HMAC_SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)` with constant-time compare **before** parsing (FR-PY-003).
2. Idempotency: insert `webhook_events(provider='razorpay', event_id (from `x-razorpay-event-id`), type, payload jsonb, received_at, processed_at, status)` with a unique `(provider, event_id)`. On conflict return 200 without reprocessing (FR-PY-005).
3. Persist first, then process in the same request (fast path) with a fallback job retry (NFR-052). State is durable before the response (NFR-055).
4. `payment.captured`:
   - Look up the `payment_orders` row by `order_id`. Verify amount and currency equal the order. A mismatch puts the event in `quarantine` and raises a Critical alert.
   - In a transaction: set `paid_at`, `razorpay_payment_id`, `paid_amount_minor`, `fx_rate` and the INR equivalent (`quote_amount_inr_minor` recomputed from the captured rate; FX source **Needs Verification**). Recompute `margin_inr_minor`. Commit the credit redemption (`REDEEM_PENDING` to `REDEEMED`, decrement the balance). Insert `transactions(type=PAYMENT_CAPTURED, project_id, amount_minor, currency, inr_equivalent_minor, fx_rate, provider_ref, actor=null, created_at)`. Transition `AWAITING_PAYMENT` to `IN_PROGRESS`. Audit `PAYMENT_CAPTURED`.
   - After commit: issue the invoice (PAY-003), system message "Payment confirmed", notify the client (`payment_confirmed` with the invoice by email), and put the project in the QQD assignment queue (SLA 15 min).
   - If the project is already `CANCELLED` or already paid by another order: record the transaction, **auto-refund** in full through the Razorpay API, and raise an ops alert.
   - If it is a change-request order (PRJ-006): mark the change request PAID and transition `DELIVERED` to `IN_PROGRESS`.
5. `payment.failed`: mark the order attempt failed (no state change on the project). Release reserved credits if the order is closed. Analytics only.
6. `refund.processed` / `refund.failed`: update `refunds` (RF-001).
7. `payment.dispute.created` (chargeback): create a chargeback record (RF-003).

**Database changes.** `webhook_events`, `transactions` (`type` enum `PAYMENT_CAPTURED, REFUND, PAYOUT, RESERVE_HOLD, RESERVE_RELEASE, CHARGEBACK, FEE, CREDIT_REDEMPTION`), and `payment_orders.status`.

**Acceptance criteria.** AC-09 (only a signed webhook advances status). Duplicate events are processed once. AC-25 (INR equivalent and FX recorded). Failed processing is retried with backoff and alerts after the final failure.

**Testing.** Signature unit tests with a known vector. E2E with replayed duplicates. A forged-signature test. An amount-mismatch test.

---

## PAY-003 · GST and export invoicing with credit notes

| Field | Value |
|---|---|
| Module | Payments / Invoicing |
| Priority | **Critical** |
| Status | Needs Verification (tax rates, SAC code, company GSTIN, place-of-supply rules) |
| PRD reference | §14.4, §14.6 (credit note on partial refund), §18.3 `GET /api/projects/:id/invoice`, FR-PY-008/009, BR-030, AC-26 |
| Frontend | AX `pages/CentralPaymentsPage.tsx` (invoice list), `pages/project-detail/tabs/PaymentsTab.tsx` |
| Dependencies | PAY-002, FND-004 |

**APIs.**
1. `GET /api/v1/projects/:id/invoice` (Session, owner CLIENT) returns `200 { "id": "inv_1", "number": "AXI/2026-27/000041", "issuedAt": "…", "url": "…signed PDF…", "expiresAt": "…", "creditNotes": [ { "number": "AXC/2026-27/000003", "url": "…" } ] }`. 404 when not paid.
2. `GET /api/v1/invoices?page=1&pageSize=20` (Session, CLIENT) is the payments page list (frontend-required by AX `CentralPaymentsPage.tsx`):
```json
{ "items": [ { "id": "inv_1", "number": "AXI/2026-27/000041", "projectId": "p_9a…", "projectCode": "AX-000123", "projectTitle": "Landing page…", "amountMinor": 4450000, "currency": "INR", "status": "paid", "issuedAt": "…", "kind": "invoice" }, { "id": "cn_1", "kind": "credit_note", "amountMinor": -1000000, "status": "refunded" } ], "total": 2 }
```

**Business logic.**
1. Issued automatically on capture (called from PAY-002 after commit, retried as a job).
2. Numbering: per financial year (April to March, IST) series `AXI/{FY}/{6-digit}` for invoices and `AXC/{FY}/{6-digit}` for credit notes. The number is allocated **only** inside the issuing transaction from a counter row `invoice_sequences(series, fy, next_value)` with `SELECT … FOR UPDATE`, so failed or cancelled payments never consume a number (AC-26, BR-030). Gapless by construction. A unique `(series, fy, seq)`.
3. Indian clients (billing country IN): a GST tax invoice with supplier GSTIN, client GSTIN if supplied, SAC code, place of supply, and CGST+SGST or IGST breakdown. The rates and SAC are **Needs Verification** (config keys `tax.gst`). International clients: an export invoice with the zero-rating declaration text from config (**Needs Verification**, CA opinion, PRD §14.4 NOTE).
4. Snapshot all invoice data (client name, address, GSTIN, line items, tax) in `invoices.data jsonb`. Invoices are immutable after issue. A correction issues a credit note and a new invoice.
5. Render a PDF (server-side template, AssignX brand), store it privately (FND-004), and serve it through a signed URL.
6. Credit note: issued automatically on refund (RF-001), referencing the original invoice number.

**Database changes.** `invoices(id, project_id, kind INVOICE|CREDIT_NOTE, series, fy, seq, number unique, references_invoice_id, currency, amount_minor, tax_minor, data jsonb, storage_key, issued_at)`, `invoice_sequences`.

**Acceptance criteria.** AC-26. An invoice is downloadable from the project and payments pages. A refunded payment has a credit note.

**Testing.** Concurrency test: 50 parallel captures produce 50 consecutive numbers with no gaps. FY rollover test on 1 April. A PDF snapshot.

---

## PAY-004 · Client-reported payment success, status polling and ops alert

| Field | Value |
|---|---|
| Module | Payments |
| Priority | High |
| Status | Not Started |
| PRD reference | §14.3 (confirmation state times out at 120 s; RULE: browser-reported success never advances status, so log it and alert) |
| Frontend | AX payment modal (post-checkout "confirming" state) |
| Dependencies | PAY-001, PAY-002, OPS-002 |

**APIs.**
1. `POST /api/v1/projects/:id/payment-intent/:orderId/client-confirmation` (Session, owner CLIENT) with body `{ "razorpayPaymentId": "pay_…", "razorpaySignature": "…" }` returns `202 { "status": "confirming" }`. It never changes project status.
2. `GET /api/v1/projects/:id/payment-status?orderId=order_…` (Session, owner CLIENT) returns `200 { "status": "confirming" | "paid" | "failed", "projectStatus": "in_progress" }`. The frontend polls it every 3 s for up to 120 s.

**Business logic.** Verify the checkout signature (Razorpay `order_id|payment_id` HMAC) to classify the report as genuine or forged, and log it to `payment_client_reports`. A job checks at +5 min: if no verified webhook has been received for that order, raise a High ops alert "client-reported payment without webhook" with the order id. **Never** transitions status.

**Acceptance criteria.** AC-09 (a forged client success does not advance status). The alert fires in the missing-webhook scenario.

**Testing.** E2E forged confirmation. Job test.

---

## PAY-005 · Decide and remediate client saved payment methods endpoints

| Field | Value |
|---|---|
| Module | Payments / Account |
| Priority | Medium |
| Status | Needs Product Decision |
| PRD reference | §14.3 (methods handled in Razorpay checkout; card data never on company infrastructure), NFR-018, BR-034 |
| Frontend | AX `pages/ProfileSettingsPage.tsx` (payment methods section), `services/userService.ts` (`getPaymentMethods`, `addPaymentMethod`, `setDefaultPaymentMethod`, `deletePaymentMethod`) |
| Dependencies | None |

**Description.** `/users/me/payment-methods` stores client-entered card brand, last4, expiry, bank name and a masked account, with a default "for escrow funding". The PRD has no saved methods. Razorpay checkout handles the instrument, and storing user-typed card metadata invites users to type full numbers into the company UI.

**Options (choose one).** (a) Remove the endpoints and the `payment_methods` table, and the frontend removes the section. **This is the recommended default.** (b) Replace them with Razorpay saved-cards tokenisation (customer id plus Razorpay token references only, listed through the Razorpay API).

**Acceptance criteria (option a).** The endpoints return 410 and the table is dropped after a data export. **(Option b)** No card field is ever accepted from the client body.

**Testing.** Per the chosen option.

---

# Module: Supervisor Portal (PRT)

## PRT-001 · Portal session and role-scoped queues

| Field | Value |
|---|---|
| Module | Portal |
| Priority | **Critical** |
| Status | Partially Implemented (only `GET /portal/messages/held`) |
| PRD reference | §5.2 queue ownership and SLAs, §11 (DEV: one role-scoped app), §11.1 / §11.2 / §11.3 navigation, §18.5 `GET /api/portal/queues/:queue`, FR-SV-001, NFR-009 |
| Frontend | None (DL `features/admin/AdminPage.tsx` is a placeholder for review, pool health, payout and dispute modules) |
| Dependencies | FND-002, DM-001, DM-002, PRJ-001 |

**APIs.**
1. `GET /api/v1/portal/me` (Session; QQD, SUPERVISOR, SUPPORT, ADMIN, FOUNDER) returns the segment, navigation and counts:
```json
{ "user": { "id": "u_s1", "fullName": "Priya S", "segment": "SUPERVISOR" },
  "navigation": ["active","sourcing","qc","moderation","doers","onboarding","performance"],
  "counts": { "active": 4, "sourcing": 1, "qc": 2, "moderation": 0, "onboarding": 1 } }
```
Navigation per segment: QQD gets `quote, assignment, disbursement, refunds, verification, training, people, rate_reference, ledger, moderation`. SUPERVISOR gets `active, sourcing, qc, moderation, doers, onboarding, performance`. SUPPORT gets `tickets, projects (read), moderation`.

2. `GET /api/v1/portal/queues/:queue?page=1&pageSize=50&sort=…`

| `queue` | Allowed roles | Contents (PRD) | Sort |
|---|---|---|---|
| `quote` | QQD | status `awaiting_quote` | URGENT/EXPRESS pinned, then oldest first |
| `assignment` | QQD | `in_progress`, `paid_at` set, `supervisor_id` null | oldest paid first |
| `disbursement` | QQD | `payouts.status in (QUEUED, FAILED)` | oldest first |
| `refunds` | QQD | refunds `APPROVED_BY_SUPPORT` awaiting execution | oldest |
| `verification` | QQD | doers with verification `SUBMITTED` | oldest |
| `active` | SUPERVISOR (own) | own projects in `in_progress` / `delivered` / revision | flagged first, then deadline |
| `sourcing` | SUPERVISOR (own) | own `in_progress` with no ACCEPTED doer | oldest |
| `qc` | SUPERVISOR (own) | own `in_review` | oldest |
| `onboarding` | SUPERVISOR (own) | doers assigned for identity confirmation (PRT-014) | oldest |
| `tickets` | SUPPORT, QQD | open tickets (SUP-003) | priority, then SLA due |

Row shape:
```json
{ "items": [ { "projectId": "p_9a…", "code": "AX-000123", "title": "…", "category": "it-software", "urgency": "EXPRESS", "status": "awaiting_quote", "enteredQueueAt": "…", "slaDueAt": "…", "slaState": "ok|warning|breached", "flagCount": 0, "deadlineUtc": "…", "assignee": { "id": "u_s1", "name": "Priya S" } } ], "total": 12 }
```
Errors: 403 when a role requests another segment's queue; 400 for an unknown queue.

**Business logic.** SLA values come from config (FND-006). `enteredQueueAt` comes from the latest relevant `project_events` row. Every project must be in exactly one queue (PRD §5.2). The stalled monitor (OPS-001) uses the same query definitions, so define them once in `QueueDefinitions`.

**Performance.** NFR-009: 500 rows under 1.5 s. Index-backed queries with keyset pagination.

**Acceptance criteria.** Each role sees only its queues. Supervisors see only their own projects. SLA state is computed correctly.

**Testing.** E2E per queue and role. A performance test with 500 seeded projects.

---

## PRT-002 · Assign a supervisor (QQD)

| Field | Value |
|---|---|
| Module | Portal / QQD |
| Priority | **Critical** |
| Status | Not Started (the legacy auto-assignment at submission must be removed, SUB-005) |
| PRD reference | §6.1 step 13, §11.1 Supervisor assignment, §18.5 `POST /api/portal/projects/:id/assign-supervisor`, §4.2 |
| Frontend | None |
| Dependencies | PRJ-001, DM-002, PRT-001, NT-001 |

**APIs.**
1. `GET /api/v1/portal/supervisors?category=design` (QQD) returns the supervisors with current load, categories and average rating:
```json
[ { "id": "u_s1", "name": "Priya S", "categories": ["design","creative-media"], "activeProjects": 3, "nearCapacity": false, "averageRating": 4.7, "verified": true } ]
```
`nearCapacity` is true when active > 4 (PRD §11.1).
2. `POST /api/v1/portal/projects/:id/assign-supervisor` (QQD, ADMIN) with `{ "supervisorId": "u_s1", "note": "Has done similar bakery sites" }` returns `200 { "projectId": "…", "supervisorId": "u_s1", "assignedAt": "…" }`.

Errors: 404; 422 `{"code":"NOT_ASSIGNABLE"}` unless status is `in_progress` and paid; 400 when the target is not an active, verified SUPERVISOR; 409 when already assigned (reassign through `PUT …/assign-supervisor` with `{ reason }`, which keeps history).

**Business logic.** Set `supervisor_id`, increment `staff_profiles.active_project_count`, write `project_events` `SUPERVISOR_ASSIGNED`, notify the supervisor (in-app, email). The supervisor joins the client channel automatically (chat access derives from `supervisor_id`). The client sees no change: no system message, same "Coordinator" label (FR-CH-002, PRD §5.1 "None visible"). Audit. Start the sourcing SLA timer (2h).

**Acceptance criteria.** The project leaves the assignment queue and appears in the supervisor's active and sourcing queues. The client view is unchanged.

**Testing.** E2E. Chat access for the new supervisor.

---

## PRT-003 · Doer directory and search (supervisor sourcing)

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.1 step 14, §10.3 Availability, §11.2 Doer sourcing, §18.5 `GET /api/portal/doers` |
| Frontend | None |
| Dependencies | DO-001, DO-003, DO-011 |

**API.** `GET /api/v1/portal/doers` (SUPERVISOR, QQD, ADMIN)
Query: `category`, `subCategory`, `level` (1 to 3), `minRating`, `availability` (`available|busy|any`; `away` is always excluded unless `includeAway=true` for QQD views), `maxLoad` (0 to 3), `previouslyWorkedWith` (bool, relative to the caller), `verified` (default true), `q` (doer code), `page`, `pageSize` ≤50.
```json
{ "items": [ { "doerId": "u_d9", "doerCode": "R-1042", "disciplines": ["design"], "subCategories": ["logo","brand-identity"], "level": 2, "averageRating": 4.6, "projectsCompleted": 14, "currentLoad": 1, "availability": "available", "verificationStatus": "VERIFIED", "previouslyWorkedWith": true, "levelCutPct": 45 } ], "total": 37 }
```
Busy doers are hidden by default but can be included (`availability=any`), because the PRD allows offering to them explicitly. Doer PII (name, email, phone) is **not** in the list. The supervisor sees the code. QQD gets PII through `GET /portal/doers/:id` (PRT-014/015) for verification only.

**Errors.** 400 for an invalid filter; 403.

**Acceptance criteria.** Filters work in combination. Away doers are excluded. Unverified doers are excluded by default.

**Testing.** E2E filter matrix.

---

## PRT-004 · Offer work to doers (direct offers, multi-doer parts, raise, open pool, self-assign)

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | **Critical** |
| Status | Not Started (`project_doers` table exists, unused) |
| PRD reference | §6.1 step 15, §6.4 Flow D, §6.7 Flow G, §10.5, §11.2 Offer / Escalation / Open pool / Self-assignment, §18.5 `POST /api/portal/projects/:id/offer-doer`, FR-DO-006, FR-SV-008, BR-021, BR-023, §16.3 "New project offer" |
| Frontend | DL consumes offers through DO-007 (`features/pool/*`, `features/messages/OfferBubble.tsx`) |
| Dependencies | PRT-003, PRT-005, DO-005 (verified state), FND-006, NT-001 |

**API 1: offer.** `POST /api/v1/portal/projects/:id/offer-doer` (SUPERVISOR owning the project, QQD, ADMIN)
Request:
```json
{ "doerId": "u_d9", "discipline": "Design", "payoutAmountInrMinor": 1800000, "scopeNote": "Logo and colour palette only", "partName": "Brand identity", "requiredTrainingModuleIds": [] }
```
Success `201`:
```json
{ "offerId": "pd_1", "status": "offered", "offerExpiresAt": "2026-12-01T14:00:00Z", "attemptNumber": 1, "guidance": { "levelCutPct": 45, "suggestedPayoutInrMinor": 2025000 } }
```
`suggestedPayoutInrMinor` = quote INR × level cut %. It is a guideline only (PRD §10.6 NOTE), shown to the supervisor and never auto-applied.
Errors: 400 (payout ≤ 0, discipline missing); 403; 404; 422 `{"code":"DOER_NOT_VERIFIED"}` (BR-023); 422 `{"code":"DOER_AWAY"}`; 422 `{"code":"DOER_SUSPENDED"}`; 422 `{"code":"DOER_AT_CAPACITY"}` when the doer has 3 active projects and is not already on this project; 409 `{"code":"OFFER_PENDING"}` when this doer already has a live offer on this project; 422 `{"code":"BRIEF_NOT_REDACTED"}` when PRT-005 has not been completed; 422 `INVALID_TRANSITION` unless `in_progress` with a supervisor.

**API 2: withdraw.** `POST /api/v1/portal/offers/:offerId/withdraw` with `{ "reason": "…" }` returns `200`. The doer sees "no longer available" (DL edge state "Offer withdrawn").

**API 3: open pool.** `POST /api/v1/portal/projects/:id/open-pool` with `{ "payoutAmountInrMinor": 2000000, "discipline": "Design", "scopeNote": "…" }` returns `201 { "poolListingId": "pl_1" }`. Errors: 422 `{"code":"OPEN_POOL_LOCKED","failedDirectOffers":1}` unless at least **2** direct offers on this project part have ended `DECLINED` or `EXPIRED` (FR-SV-008).

**API 4: self-assign.** `POST /api/v1/portal/projects/:id/self-assign` with `{ "reason": "No qualified doer accepted" }`. Allowed after the open pool has been tried, **or** by QQD after the 3rd flag (PRD §6.5). It is recorded as such (`project_events` `SELF_ASSIGNED`) and the supervisor can then submit for QC themselves.

**Business logic (offer).**
1. Create `project_doers` (status OFFERED, `offer_expires_at = now + offer.expiryMinutes (120)`, `attempt_number`, `part_name`, `discipline`, `payout_amount_inr`, `scope_note`, `offered_by`).
2. Schedule `offer-expiry-warning` at −30 min (doer notification "Offer expiring in 30 min") and `offer-expiry` at expiry (status EXPIRED, treated as a decline; notify the supervisor).
3. Notify the doer (`new_offer`: in-app, email, push). Dolancer-branded and payout shown in INR before TDS.
4. "Raise and retry" is a new offer with a higher payout; the attempts counter is shared per part.
5. Multi-doer: each part is independent. Parts are distinguished by `part_name`. The project counts once per doer against the cap (FR-DO-009).
6. Audit `DOER_OFFERED` with the payout (INTERNAL).
7. `expected_doer_cost` is updated to the sum of accepted payouts upon acceptance (DO-007), which drives the margin.

**Database changes.** `project_doers` add `attempt_number smallint`, `part_name text`, `offered_by uuid`, `withdrawn_at`, `decline_reason text`, `declined_at`, `source enum DIRECT|OPEN_POOL|SELF`. `pool_listings(id, project_id, part_name, discipline, payout_amount_inr_minor, scope_note, opened_by, opened_at, claimed_by null, claimed_at null, closed_at null)`.

**Acceptance criteria.** Flow D is enforceable end to end. The open pool is locked before 2 failures. Unverified doers cannot receive offers (FR-DO-006).

**Testing.** E2E Flow D with a fake clock. Multi-doer Flow G. Cap tests.

---

## PRT-005 · Brief redaction for doers

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §10 RULE (supervisor redacts identifying information), §10.5 (brief and attachments "redacted"), FR-DO-010, BR-001 |
| Frontend | DL `features/pool/PoolCard.tsx`, `features/pool/ClaimDrawer.tsx`, `features/work/WorkbenchPage.tsx` (`doer_brief`) |
| Dependencies | DM-001, FND-004 |

**APIs.**
1. `GET /api/v1/portal/projects/:id/doer-brief` (SUPERVISOR owner, QQD) returns the current redacted brief or a suggested draft:
```json
{ "status": "draft|approved", "brief": "Landing page for a small bakery…", "answers": [ { "key": "workType", "label": "What kind of work", "value": "New website" } ], "attachments": [ { "sourceFileId": "f_1", "included": false, "redactedFileId": null } ], "warnings": [ { "type": "email", "excerpt": "…contact j***@acme.com…" } ] }
```
`warnings` comes from a detection pass (the screening LLM in "identity in brief" mode plus pattern hints) that flags emails, phones, URLs, company names and personal names in the client description, answers and file names.
2. `PUT /api/v1/portal/projects/:id/doer-brief` with `{ "brief": "…", "answers": [...], "attachments": [ { "sourceFileId": "f_1", "include": true, "redactedFileId": "f_77" } ] }` returns `200 { "status": "approved", "approvedAt": "…", "approvedBy": "u_s1" }`. A redacted copy of a file is uploaded through `POST /api/v1/portal/projects/:id/doer-brief/files` (kind `BRIEF_REDACTED`).

**Business logic.** A doer-facing endpoint (DO-007, DO-009) only ever reads the approved redacted brief, never `projects.description` or the original attachments. The offer is blocked until the brief is approved (PRT-004 `BRIEF_NOT_REDACTED`). Audit `DOER_BRIEF_APPROVED`. Edits after offers exist create a new version, and doers see the latest.

**Database changes.** `doer_briefs(project_id pk, brief text, answers jsonb, status, version, approved_by, approved_at, updated_at)`. Attachments of kind `BRIEF_REDACTED` with `source_file_id`.

**Acceptance criteria.** No doer endpoint returns the original description or original files (the leak test seeds a client email in the description and asserts absence).

**Testing.** E2E. Detection unit tests.

---

## PRT-006 · Working link and anonymous workspace identities

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | **Critical** |
| Status | Needs Verification (workspace provider) |
| PRD reference | §6.1 step 17, §10.5 Working link / Blocking, §11.2 Workspace setup (RULE, DEV pool expert-01..50), §18.5 `POST /api/portal/projects/:id/working-link`, FR-SV-007, FR-DO-012, BR-018, BR-020, AC-19, §16.3 "Working link ready" |
| Frontend | DL `features/work/WorkingLinkCard.tsx`, `features/work/api.ts` `setWorkingDoc` (**Conflict C-8:** the doer currently sets the link; it becomes read-only for the doer) |
| Dependencies | DO-007, FND-003 |

**APIs.**
1. `GET /api/v1/portal/workspace-identities?available=true` (SUPERVISOR, QQD) returns `[ { "id": "wi_7", "handle": "expert-07@work.assignexperts.in", "status": "available" } ]`.
2. `POST /api/v1/portal/projects/:id/working-link` (SUPERVISOR owner)
```json
{ "projectDoerId": "pd_1", "url": "https://docs.google.com/document/d/…/edit", "workspaceIdentityId": "wi_7", "shared": false }
```
`shared:true` with several `projectDoerId`s (array form `projectDoerIds`) supports a genuinely joint workspace (Flow G step 5). Success `200`: `{ "projectDoerId": "pd_1", "workingLinkSet": true, "workspaceIdentity": "expert-07@…" }`.
Errors: 400 for a non-https URL, a URL >2048 chars or a domain not in the configured workspace allowlist (`workspace.allowedDomains`); 404; 422 `{"code":"DOER_NOT_ACCEPTED"}`; 409 `{"code":"IDENTITY_IN_USE"}`.
3. `POST /api/v1/admin/workspace-identities` (ADMIN) manages the identity pool (create or retire handles). Credentials are never stored in the API, only the handle and status.

**Business logic.** Store `project_doers.working_link` (INTERNAL) and `workspace_identity_id`. Mark the identity `in_use` for that doer and project, and release it at project completion or cancellation. Notify the doer `working_link_ready` (in-app, push). Write the project event `WORKING_LINK_SET`, which unblocks the doer's start (DO-009). The doer view returns the link only to the assigned doer. The client view never includes it (BR-020). Client live view (PRJ-010) begins.

**Database changes.** `workspace_identities(id, handle unique, provider, status AVAILABLE|IN_USE|RETIRED, assigned_project_doer_id null, updated_at)`. `project_doers.workspace_identity_id`.

**Acceptance criteria.** AC-19 (start is rejected until the link exists). The doer cannot set or modify the link. The client never receives it.

**Testing.** E2E. Leak test.

---

## PRT-007 · Supervisor progress updates and snapshots

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | High |
| Status | Not Started |
| PRD reference | §9.3 Progress indicator and Live progress, §11.2 Oversight, §18.5 `POST /api/portal/projects/:id/progress` and `/snapshot`, §16.2 "Progress update" (in-app only), §21.5 (48h stale alert) |
| Frontend | AX `pages/project-detail/tabs/ProgressTab.tsx` (consumer); DL `features/work/api.ts` `setProgress` (doer stage note, see DO-009) |
| Dependencies | PRJ-003, FND-004, NT-001, OPS-001 |

**APIs.**
1. `POST /api/v1/portal/projects/:id/progress` (SUPERVISOR owner) with `{ "percent": 40, "label": "Drafting section 2" }` returns `200 { "percent": 40, "label": "…", "updatedAt": "…" }`. Errors: 400 (percent 0 to 100 integer, label 1 to 120 chars); 422 unless status is `in_progress` or `in_review`.
2. `POST /api/v1/portal/projects/:id/snapshots` (multipart `file` optional plus `note` ≤500; at least one required) returns `201 { "id": "s_1", "note": "Homepage hero draft", "fileId": "f_9", "postedAt": "…" }`.
3. `DELETE /api/v1/portal/projects/:id/snapshots/:snapshotId` returns `204` (supervisor correction).
4. `GET /api/v1/portal/projects/:id/doer-progress` returns the doer stage notes (DO-009), which are visible to staff only.

**Business logic.** Progress is supervisor-set, not computed (PRD §9.3). Each update sets `progress_updated_at` and sends an in-app `progress_update` to the client (in-app only per matrix, batched to at most one per hour). Snapshots are client-visible (`client_visible = true`, kind SNAPSHOT) once scanned clean. For non-viewer categories, a `progress-stale` job alerts the supervisor when no snapshot has been posted in 48h (PRD §9.3: "minimum one every 48 hours"). Image snapshots must have EXIF metadata stripped server-side (identity leak risk).

**Acceptance criteria.** The client sees the percent, label and snapshots in PRJ-003. A stale project raises an internal alert after 48h, and the client sees nothing different.

**Testing.** E2E. EXIF strip test. Stale job test.

---

## PRT-008 · QC checklist, bounce back and quality reports

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.1 step 21, §11.2 QC checklist and QC checklists by category, Quality report, FR-SV-010, §7.6 (vendor never named) |
| Frontend | DL `features/work/WorkbenchPage.tsx` (`qcBounceCount`, `lastBounceReason`) |
| Dependencies | FND-006 (checklist config), DO-009, PRJ-001 |

**APIs.**
1. `GET /api/v1/portal/projects/:id/qc` (SUPERVISOR owner, QQD) returns the checklist template for the category plus the current record:
```json
{ "category": "writing-content", "items": [ { "key": "brief_coverage", "label": "Brief coverage", "checked": false }, { "key": "originality_report", "label": "Originality and AI report attached", "checked": false, "requiresAttachment": "QUALITY_REPORT" }, { "key": "factual_accuracy", "label": "Factual accuracy", "checked": false }, { "key": "tone_match", "label": "Tone match", "checked": false }, { "key": "formatting", "label": "Formatting", "checked": false } ], "notes": null, "completedAt": null }
```
Templates are seeded per PRD §11.2 for all 8 categories. "Something Else" starts empty and the supervisor adds custom items (`POST …/qc/items`).
2. `PUT /api/v1/portal/projects/:id/qc` with `{ "items": [ { "key": "brief_coverage", "checked": true } ], "notes": "…" }` returns `200` with the record and `complete: boolean`.
3. `POST /api/v1/portal/projects/:id/quality-reports` (multipart) uploads a kind `QUALITY_REPORT` file (stays `client_visible=false` until approval).
4. `POST /api/v1/portal/projects/:id/bounce` with `{ "projectDoerId": "pd_1", "reason": "Section 3 misses the audience brief" }` transitions `IN_REVIEW` to `IN_PROGRESS`, increments `project_doers.qc_bounce_count`, sets `last_bounce_reason`, notifies the doer (`revision_requested` in Dolancer copy) and posts in the internal channel.

**Business logic.** `complete` is true when all items are checked **and** required attachments exist. The QC record is versioned per delivery round (revisions start a new round). Audit `QC_COMPLETED`.

**Database changes.** `qc_records(id, project_id, round int, items jsonb, notes, completed_at, completed_by)`. `project_doers` add `qc_bounce_count int default 0`, `last_bounce_reason text`.

**Acceptance criteria.** Delivery (PRT-009) is impossible without a complete QC record for the current round.

**Testing.** Template seed snapshot. E2E bounce.

---

## PRT-009 · Upload deliverables and mark delivered

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.1 step 22, §11.2 Delivery, §18.5 `POST /api/portal/projects/:id/deliver`, FR-SV-010, FR-PR-007, §13.3 "Your work has been delivered", §16.2 Delivered, §16.2 approval reminders day 3 and 7 |
| Frontend | AX consumer `pages/project-detail/tabs/DeliverablesTab.tsx`; DL `features/work/WorkbenchPage.tsx` ("Client approval pending") |
| Dependencies | PRT-008, FND-004, PRJ-001, NT-001 |

**APIs.**
1. `POST /api/v1/portal/projects/:id/deliverables` (multipart, SUPERVISOR owner) returns a kind `DELIVERABLE` upload object (`client_visible=false`).
2. `DELETE /api/v1/portal/projects/:id/deliverables/:fileId` returns `204` before delivery only.
3. `POST /api/v1/portal/projects/:id/deliver` with `{ "note": "Final files attached. Source files are in the zip." }` (note ≤2000) returns `200 { "status": "delivered", "deliveredAt": "…" }`.

Errors: 422 `{"code":"QC_INCOMPLETE"}`; 422 `{"code":"NO_DELIVERABLES"}`; 422 `{"code":"FILES_PENDING_SCAN"}`; 422 `INVALID_TRANSITION` unless `in_review`; 403; 404.

**Business logic.** Transition `IN_REVIEW` to `DELIVERED`. Set `delivered_at` and `delivery_note`. Move each accepted doer's payout into `balance_pending_inr` (PO-004). System message "Your work has been delivered". Notify the client (`delivered`: all four channels). Schedule `approval-reminder` jobs at day 3 and day 7, and the silent-release eligibility at day 14 (PRT-010). Remove it from the supervisor's active queue (PRD §5.1). Audit `PROJECT_DELIVERED`.

**Acceptance criteria.** FR-SV-010 is enforced. Deliverables stay non-downloadable to the client until approval.

**Testing.** E2E. Error per guard.

---

## PRT-010 · Silent payout release after 14 days of client silence

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | High |
| Status | Not Started |
| PRD reference | §5.2 (Delivered: 14 days, silent payout release), §10.7, §14.1 RULE, §18.5 `POST /api/portal/projects/:id/release-payout`, BR-007, AC-15 |
| Frontend | None |
| Dependencies | PRT-009, PO-001, PO-004 |

**API.** `POST /api/v1/portal/projects/:id/release-payout` (SUPERVISOR owner, QQD) with `{ "reason": "Client unresponsive after day-3 and day-7 reminders" }` returns `200 { "payoutReleasedAt": "…", "payouts": [ { "payoutId": "po_1", "status": "queued" } ] }`.
Errors: 422 `{"code":"RELEASE_NOT_YET_ALLOWED","eligibleAt":"…"}` when `delivered_at + 14d > now`; 422 unless status is `delivered`; 409 when already released; 403; 404.

**Business logic.** Set `payout_released_at`. Create `payouts` QUEUED for each accepted doer and move pending to available (PO-004). **The client-side status stays `delivered`** (PRD §10.7), and deliverables stay gated until the client approves. Notify QQD (disbursement queue) and the doer (`project_approved` equivalent copy "Payment released"; **Needs Verification** on the exact doer copy). Audit `PAYOUT_RELEASED_SILENT`. A daily job lists eligible projects in the supervisor's active queue with a "release available" flag.

**Acceptance criteria.** AC-15 (payout is triggered only on approval or this release). Release before 14 days returns 422.

**Testing.** E2E with a fake clock.

---

## PRT-011 · Supervisor rating of doers

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §10.10 Supervisor rating (quality, timeliness, communication), §17.8 `ratings` |
| Frontend | DL `features/dashboard/*` RatingCard and `features/profile/ProfilePage.tsx` (consumers) |
| Dependencies | PRJ-008 (ratings table), DO-011 |

**API.** `POST /api/v1/portal/projects/:id/doer-ratings` (SUPERVISOR owner) with `{ "projectDoerId": "pd_1", "quality": 5, "timeliness": 4, "communication": 5, "comment": "…" }` returns `201`. Allowed once the project is `completed` or the payout has been released. Errors: 409 when already rated; 422 when the project is not finished.

**Business logic.** Insert three `ratings` rows (dimension). Recompute the doer average (PRJ-008 formula). If the average is below 4.0, flag for supervisor review (`doer_profiles.review_flag = true`, PRD §10.6 "Rating floor").

**Acceptance criteria.** The doer sees per-project ratings without client identity (DO-011).

**Testing.** E2E.

---

## PRT-012 · Flag handling, written plan and silent doer reassignment

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | High |
| Status | Not Started |
| PRD reference | §6.5 Flow E, §11.2, §13.3 (no reassignment mechanics shown) |
| Frontend | None |
| Dependencies | PRJ-007, PRT-004, CH-002 |

**APIs.**
1. `GET /api/v1/portal/projects/:id/flags` returns the flags with due times and state.
2. `POST /api/v1/portal/projects/:id/flags/:number/respond` with `{ "message": "We have added a second expert…", "isPlan": true }` posts to the client channel as Coordinator. It sets `responded_at` and, when `isPlan`, `plan_posted_at`. Required for flag 2.
3. `POST /api/v1/portal/projects/:id/doers/:projectDoerId/remove` with `{ "reason": "quality", "liabilityNote": "…" }` sets the doer's status REMOVED, revokes their working-link identity, decrements their load and gives them a neutral notification ("This project has been reassigned"). The client is **not** notified and **no** system message is posted (PRD §6.5: "Nothing about the reassignment"). The supervisor then offers to another doer (PRT-004). The payout outcome for the removed doer goes through RF-002-style liability (`payout_status WITHHELD|PARTIAL` with reason).

**Acceptance criteria.** Reassignment produces no client-visible event. The flag response SLA is tracked.

**Testing.** E2E. Client-view assertion of no change.

---

## PRT-013 · Project-specific required training

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §6.2 step 12, §10.8 (project-specific, never a general gate), RULE §10.8, FR-DO-007, BR-022 |
| Frontend | DL `features/training/TrainingPage.tsx` (assigned modules) |
| Dependencies | PRT-016, DO-013, PRT-004 |

**API.** Included in PRT-004 `requiredTrainingModuleIds`, plus `PUT /api/v1/portal/projects/:id/doers/:projectDoerId/required-training` with `{ "moduleIds": ["tm_3"] }`.

**Business logic.** Stored in `project_required_training(project_doer_id, module_id)`. The doer sees it as "Required for this project" (DO-013). **Start** (DO-009) for that project is blocked with 422 `{"code":"PROJECT_TRAINING_REQUIRED","modules":[…]}` until the module is completed. Accepting the offer is **not** blocked, and nothing else on the platform is gated (BR-022). Only published modules can be required.

**Acceptance criteria.** Training never blocks the offer, verification or onboarding, only that project's start.

**Testing.** E2E.

---

## PRT-014 · Doer verification review, identity confirmation and PAN hashing

| Field | Value |
|---|---|
| Module | Portal / QQD and Supervisor |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.2 steps 7 to 11, §10.4, §11.1 Verification, §11.2 Onboarding, §18.5 `GET,POST /api/portal/doers`, FR-DO-005, BR-024, §16.3 "Verification approved/rejected", NFR-020 |
| Frontend | DL `features/verification/VerificationPage.tsx` (consumer of the status) |
| Dependencies | DO-005, DO-006, FND-004, FND-005, FND-010, AX-005 (blacklist) |

**APIs.**
1. `GET /api/v1/portal/verifications?status=submitted` (QQD) returns the queue rows: `{ doerId, doerCode, fullName, submittedAt, documents: [ { id, type: "PAN"|"PHOTO_ID", status } ], payoutMethod: { type: "bank", nameMatch: true } }`.
2. `GET /api/v1/portal/verifications/:doerId/documents/:docId` (QQD, the assigned SUPERVISOR) returns a signed URL valid for 5 min (audited view: `KYC_DOC_VIEWED`).
3. `POST /api/v1/portal/verifications/:doerId/document-check` (QQD) with `{ "decision": "ok" | "reject", "reason": "PAN not legible", "assignSupervisorId": "u_s1" }`. On "ok" it assigns the supervisor for the onboarding conversation, and the doer enters that supervisor's onboarding queue. On "reject" it sets status REJECTED and notifies the doer with the reason and a resubmit route (`verification_rejected`).
4. `POST /api/v1/portal/verifications/:doerId/confirm-identity` (SUPERVISOR assigned, QQD) with `{ "decision": "verified" | "reject", "notes": "Video call 1 Dec, ID matched", "reason": null }`. On verified it sets `verification_status = VERIFIED`, `verified_at`, `verified_by = caller`, `level = 1`, and the doer becomes eligible for offers. It notifies `verification_approved`.
5. On VERIFIED (same transaction): compute `pan_hash = HMAC_SHA256(normalisedPAN, PAN_HASH_KEY)` and store it. Check the blacklist. On a match, reject with reason `BLACKLISTED` and escalate to QQD. Schedule `pan-doc-deletion` at verified_at + **≤30 days** (configurable, default 7) that deletes the raw PAN and ID images from storage and nulls the encrypted PAN number except its last 4 characters (BR-024). The hash is kept indefinitely.

**Business logic.** Two-person flow: QQD checks the documents, the supervisor confirms identity (PRD §11.1 / §6.2). Every decision is audited (`DOER_VERIFIED`, `DOER_REJECTED`). A doer who is REJECTED can resubmit (DO-005). The PRD states that "PAN must be on file before any payout" (FR-PO-003): keep the encrypted PAN number (not the document) until the TDS filings need it. **Needs Verification:** whether retaining the encrypted PAN number for TDS conflicts with "raw document deleted". This design deletes the **document images** and retains the encrypted PAN **number** for statutory TDS, and the policy must disclose it.

**Database changes.** `verification_documents(id, doer_id, type PAN|PHOTO_ID|SELFIE, storage_key, status, uploaded_at, deleted_at)`. `doer_profiles` add `pan_encrypted bytea`, `pan_last4`, `verification_rejected_reason`, `onboarding_supervisor_id`. `blacklist(id, pan_hash, phone_hash, bank_hash, reason, created_at, created_by)`.

**Acceptance criteria.** Documents are deleted within the configured window (job test). A blacklisted PAN cannot be verified. QQD verifies supervisors directly (PRT-015, separate).

**Testing.** E2E for the whole flow. The deletion job with a fake clock. Hash determinism test.

---

## PRT-015 · Internal staff management (supervisor and support appointment, verification and people directory)

| Field | Value |
|---|---|
| Module | Portal / QQD |
| Priority | High |
| Status | Not Started |
| PRD reference | §4.1 (Supervisor and Support approved by QQD), §11 (segments), §11.1 People, FR-SV-014, §4.2 (Verify supervisor: QQD, Admin) |
| Frontend | None |
| Dependencies | FND-001, AX-004, AUTH-002 (portal surface) |

**APIs.**
1. `POST /api/v1/portal/staff` (QQD, ADMIN) with `{ "email": "priya@assignexperts.in", "fullName": "Priya S", "phoneE164": "+9198…", "segment": "SUPERVISOR"|"SUPPORT", "categories": ["design"] }` returns `201 { "userId": "u_s1", "status": "invited" }`. It sends an invite email with portal OTP sign-in. The cross-surface uniqueness check applies (a staff email cannot be a client or doer).
2. `POST /api/v1/portal/staff/:userId/verify` (**QQD only, no delegation**) with `{ "notes": "…" }` sets `staff_profiles.verified_at` and `verified_by`. An unverified supervisor cannot be assigned projects (PRT-002 400).
3. `PATCH /api/v1/portal/staff/:userId` updates categories or deactivates (`status`).
4. `GET /api/v1/portal/people?type=doer|supervisor|support&status=…&q=…` returns the directory with status (PRD §11.1 "People").

**Business logic.** QQD and Admin roles **cannot** be created here (AX-004, founder only). Audit `ROLE_APPOINTED` and `STAFF_VERIFIED`.

**Acceptance criteria.** A supervisor created by QQD can sign in on the portal surface only. A Support user cannot create staff.

**Testing.** E2E role matrix.

---

## PRT-016 · Training module management (QQD)

| Field | Value |
|---|---|
| Module | Portal / QQD |
| Priority | Medium (P1) |
| Status | Not Started |
| PRD reference | §10.8, §11.1 Training management, §17.8 `training_modules`, `training_completions`, §18.5 `GET,POST /api/portal/training`, FR-SV-013 |
| Frontend | DL `features/training/*` (consumer; lessons with body, questions, grading) |
| Dependencies | FND-004 |

**APIs** (QQD, ADMIN):
- `GET /api/v1/portal/training?state=draft|published|archived`
- `POST /api/v1/portal/training`:
```json
{ "title": "Working in the company workspace", "description": "…", "audience": "doer"|"supervisor"|"both", "categories": ["writing-content"], "body": "<rich text html>", "videoUrl": "https://…", "attachmentIds": ["f_5"], "questions": [ { "prompt": "Where must you create working files?", "options": ["Personal Drive","Company workspace"], "correctIndex": 1 } ], "passMarkPct": 80, "order": 3 }
```
- `PUT /api/v1/portal/training/:id`
- `POST /api/v1/portal/training/:id/publish` and `/archive`
- `GET /api/v1/portal/training/reports?moduleId=&category=` returns completion rates per module, per doer and per category (PRD §11.1 Reporting).

**Business logic.** The body is sanitised HTML (allowlist). `videoUrl` is restricted to configured embed domains. `correctIndex` is never returned to doers (DL uses a `lesson_questions_public` view without answers). Editing a published module creates a new version, and completions record the version.

**Database changes.** `training_modules(id, title, description, audience, categories text[], body, video_url, pass_mark_pct, state, version, order_index, created_by, updated_at)`, `training_questions(id, module_id, prompt, options jsonb, correct_index, sort_order)`, `training_completions(id, user_id, module_id, module_version, score, passed, completed_at)` with unique `(user_id, module_id, module_version)`.

**Acceptance criteria.** Draft modules are invisible to doers. Archived modules stay visible in completion history.

**Testing.** E2E CRUD and publish. A test that answers are never leaked.

---

## PRT-017 · Supervisor performance view

| Field | Value |
|---|---|
| Module | Portal / Supervisor |
| Priority | Low |
| Status | Not Started |
| PRD reference | §11.2 Navigation "My performance: ratings, delivery record, flag history" |
| Frontend | None |
| Dependencies | PRJ-008, PRJ-007, PRT-009 |

**API.** `GET /api/v1/portal/me/performance?from=&to=` (SUPERVISOR) returns:
```json
{ "averageRating": 4.7, "ratingsCount": 31, "delivered": 28, "onTimePct": 89, "avgQcHours": 3.1, "flags": { "total": 4, "byReason": { "delay": 3, "quality": 1 } }, "revisionsPerProject": 0.6 }
```
On-time means `delivered_at <= paid_at + delivery_duration_hours`.

**Acceptance criteria.** Values match fixtures.

**Testing.** Unit aggregation tests.

---

# Module: Dolancer Doer APIs (DO)

> All DO endpoints are under `/api/v1/doer/*`, require a session with role **DOER**, and use the doer serialiser (FND-003). Dolancer currently calls Supabase (see `existing-api-inventory.md` §9). Each ticket names the Dolancer function it replaces so the frontend can re-point.

## DO-001 · Doer onboarding profile (fields, sub-categories, experience, country and terms)

| Field | Value |
|---|---|
| Module | Dolancer / Onboarding |
| Priority | **Critical** |
| Status | Partially Implemented (`doer_profiles` columns exist; no endpoints) |
| PRD reference | §6.2 steps 1 to 5, §10.2, §10.3 Profile, §17.3, §18.4 `GET,PATCH /api/doer/profile`, FR-DO-001/002/003/018 |
| Frontend | DL `features/auth/CountryOnboardingPage.tsx` (country, WhatsApp, DOB), `features/auth/api.ts` (`fetchMyCountry`, `setMyCountry`, `updateProfileBasics`), `features/dashboard/api.ts` (`fetchProfile`), `features/skills/SkillsPage.tsx` and `api.ts` (`fetchSkills`, `addSkill`, `removeSkill`), `features/profile/ProfilePage.tsx` |
| Dependencies | AUTH-002 (signup creates the user and `doer_profiles`), SUB-001 (taxonomy) |

**APIs.**
1. `GET /api/v1/doer/profile`:
```json
{
  "doerCode": "R-1042", "fullName": "Jane Doe", "email": "jane@…", "phoneE164": "+9198…", "whatsappE164": "+9198…", "country": "IN", "timezone": "Asia/Kolkata",
  "fields": ["design","creative-media"], "subCategories": ["logo","brand-identity","video-editing"],
  "experienceTier": "INTERMEDIATE", "yearsExperience": 4,
  "portfolio": [ { "id": "pf_1", "type": "link", "url": "https://behance.net/…", "title": "Brand work" }, { "id": "pf_2", "type": "file", "fileId": "f_40", "fileName": "deck.pdf" } ],
  "availability": "available", "availabilityLockedReason": null,
  "verificationStatus": "UNVERIFIED", "level": 1,
  "terms": { "acceptedVersion": "dolancer-tos-2026-11", "acceptedAt": "…", "currentVersion": "dolancer-tos-2026-11", "needsReacceptance": false },
  "profileComplete": true
}
```
2. `PATCH /api/v1/doer/profile` with any of `{ fullName, whatsappE164, timezone, fields, subCategories, experienceTier, yearsExperience }`. `email`, `dateOfBirth`, `country` and `doerCode` are read-only here.
3. `PUT /api/v1/doer/profile/country` with `{ "country": "IN" }` is allowed once, at onboarding (DL "Country is set once at signup"). Afterwards it returns 409 `{"code":"COUNTRY_LOCKED"}`. **Needs Verification:** PRD §14.5 pays doers in INR only and Dolancer payouts are "India only", so a non-IN country should be rejected with 422 `{"code":"COUNTRY_NOT_SUPPORTED"}` until product confirms.
4. `POST /api/v1/doer/terms/accept` with `{ "documentVersion": "dolancer-tos-2026-11", "privacyVersion": "…" }` records IP assignment and NDA acceptance (FR-DO-018).
5. `GET /api/v1/config/categories` (SUB-001) is the taxonomy source (replaces DL `skills` table and `features/skills/catalog.ts`).

**Validations.** `fields` must be ⊆ the category slugs (at least one required for `profileComplete`). `subCategories` must belong to the selected fields (PRD §10.3 "filtered by the selected fields"). `yearsExperience` 0 to 60. `experienceTier` is in the enum (self-declared, informational). The name is 2 to 80. `profileComplete` = fields ≥1, subCategories ≥1, portfolio ≥1 (DO-002), terms accepted.

**Business logic.** Onboarding never blocks the dashboard (FR-DO-001). `profileComplete` only feeds the readiness checklist (DO-004). A Terms version bump sets `needsReacceptance` and the next offer acceptance requires re-acceptance anyway (DO-007).

**Errors.** 400 field errors; 409 `COUNTRY_LOCKED`; 403 for non-doers.

**Acceptance criteria.** A doer can complete the onboarding steps 3 to 5 via these endpoints and land on a working dashboard. The country is immutable after being set.

**Testing.** E2E onboarding. Validation of sub-category to field consistency.

---

## DO-002 · Doer portfolio items

| Field | Value |
|---|---|
| Module | Dolancer / Onboarding |
| Priority | High |
| Status | Not Started (`portfolio_items` json column only) |
| PRD reference | §6.2 step 3, §10.2 step 4 ("at least one item"), §10.3 Profile |
| Frontend | DL `features/profile/ProfilePage.tsx` (no portfolio UI yet beyond bio; needs adding) |
| Dependencies | DO-001, FND-004 |

**APIs.**
- `POST /api/v1/doer/portfolio` (JSON for a link: `{ "type": "link", "url": "https://…", "title": "…" }`; multipart for a file: `type=file`, `file`, `title`) returns `201 { "id": "pf_3", … }`.
- `DELETE /api/v1/doer/portfolio/:id` returns `204`.
- `GET /api/v1/doer/portfolio/:id/file` returns a signed URL.

**Validations.** URLs must be https and ≤2048 chars. Files: PDF, images, docx, ≤25MB, max 20 items. Scanned (FND-004).

**Business logic.** Portfolio items are visible to supervisors and QQD only (PRT-003 detail), and never to clients.

**Acceptance criteria.** At least one item counts toward `profileComplete`.

**Testing.** E2E link and file.

---

## DO-003 · Availability and concurrency auto-busy

| Field | Value |
|---|---|
| Module | Dolancer |
| Priority | **Critical** |
| Status | Not Started (DL enforces the cap only in Zustand: `stores/` availability guardrail) |
| PRD reference | §10.3 Availability (DEV), FR-DO-008, BR-021, AC-18 |
| Frontend | DL `features/dashboard/AvailabilityToggle.tsx`, `features/dashboard/api.ts` `setAvailability`; handoff §1 |
| Dependencies | DO-001, DO-007 |

**API.** `PUT /api/v1/doer/availability` with `{ "availability": "available" | "busy" | "away" }` returns:
```json
{ "availability": "busy", "activeProjects": 3, "cap": 3, "lockedReason": "at_capacity" }
```
Errors: 422 `{"code":"AT_CAPACITY","message":"You have 3 active projects. Availability returns automatically when one finishes.","activeProjects":3}` when setting `available` at the cap (PRD DEV: "Do not let a doer set Available while at the cap").

**Business logic.**
1. The default is `available`.
2. `active_project_count` = count of `project_doers` with status ACCEPTED where the project is not COMPLETED or CANCELLED (one per project, even multi-part, FR-DO-009). Maintain it transactionally on accept, complete, remove and cancel. Add a nightly reconciliation job.
3. On reaching the cap, the server sets `availability = busy` with `availability_auto = true`. When dropping below the cap and `availability_auto` is true, it reverts to `available`.
4. Away doers are excluded from offers. Busy doers are hidden from default search but can receive explicit offers (PRT-003, PRT-004).

**Acceptance criteria.** AC-18 (with the cap check in DO-007). The availability flip is visible on the next profile fetch.

**Testing.** Unit state machine. E2E toggle at the cap.

---

## DO-004 · Readiness checklist (non-blocking)

| Field | Value |
|---|---|
| Module | Dolancer |
| Priority | High |
| Status | Not Started (DL computes it from 5 Supabase tables, including training as a gate) |
| PRD reference | §6.2 steps 5 and 6, §10.3 Readiness prompt, §10.4 states table, FR-DO-001, FR-DO-007, AC-20 |
| Frontend | DL `features/dashboard/api.ts` `fetchGateState` (`DoerGateState`), `features/home/SetupDashboard.tsx`, `features/home/StageGate.tsx`, `features/home/steps.ts`, `features/dashboard/AttentionStrip.tsx` |
| Dependencies | DO-001, DO-002, DO-005, DO-006 |

**API.** `GET /api/v1/doer/readiness`:
```json
{
  "prompt": "Want to start earning? Get verified.",
  "eligibleForOffers": false,
  "items": [
    { "key": "profile", "label": "Complete your profile", "done": true },
    { "key": "portfolio", "label": "Add a portfolio item", "done": true },
    { "key": "verification", "label": "Verify your identity", "done": false, "state": "UNVERIFIED" },
    { "key": "payout", "label": "Add payout details", "done": false }
  ],
  "done": 2, "total": 4,
  "training": { "recommendedModules": 3, "completed": 1, "gating": false }
}
```
**Business logic.** `eligibleForOffers` = verification VERIFIED **and** account ACTIVE **and** not REMOVED (PRD §10.4). Training is reported but **never** part of `eligibleForOffers` (FR-DO-007; replaces DL's `trainingDone` in `unlocked`, Conflict C-9). The doer "application" (DL `doer_applications`) is not in the PRD and is not part of readiness (Conflict C-11). The response never says "pending approval" as a terminal state (FR-DO-001).

**Acceptance criteria.** AC-20. A new doer gets a 200 with a working checklist.

**Testing.** E2E per state.

---

## DO-005 · Verification submission (PAN, photo ID)

| Field | Value |
|---|---|
| Module | Dolancer / Verification |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.2 step 7, §10.4, §18.4 `POST /api/doer/verification`, FR-DO-004, NFR-020, §16.3 (approved and rejected notifications) |
| Frontend | DL `features/verification/VerificationPage.tsx`, `features/verification/api.ts` (`fetchKycStatus`, `submitKyc`, `validateIdentityFile`, `PAN_PATTERN`) |
| Dependencies | FND-004, DO-006, PRT-014 |

**APIs.**
1. `GET /api/v1/doer/verification` returns `{ "status": "UNVERIFIED"|"SUBMITTED"|"VERIFIED"|"REJECTED", "rejectedReason": null, "submittedAt": null, "verifiedAt": null, "documents": [ { "type": "PAN", "uploaded": true }, { "type": "PHOTO_ID", "uploaded": false } ], "panLast4": "234F", "payoutMethodOnFile": true }`. DL maps `pending` to UNVERIFIED and `approved` to VERIFIED.
2. `POST /api/v1/doer/verification/documents` (multipart: `type` = PAN | PHOTO_ID | SELFIE, `file`) returns `201 { "documentId": "vd_1", "type": "PAN", "scanStatus": "pending" }`. It is stored encrypted at rest in a separate private bucket with no doer read-back (DL comment: "doer has insert permission but no read policy").
3. `POST /api/v1/doer/verification` with `{ "panNumber": "ABCDE1234F", "panDocumentId": "vd_1", "photoIdDocumentId": "vd_2", "photoIdType": "AADHAAR"|"PASSPORT"|"DRIVING_LICENCE"|"VOTER_ID", "selfieDocumentId": null }` returns `200 { "status": "SUBMITTED", "submittedAt": "…" }`.

Errors: 400 for the PAN format `^[A-Z]{5}[0-9]{4}[A-Z]$` or missing documents; 422 `{"code":"PAYOUT_METHOD_REQUIRED"}` (FR-DO-004 requires payout details; DL also orders payout first); 409 `{"code":"ALREADY_SUBMITTED"}` while SUBMITTED; 409 when already VERIFIED; 422 `{"code":"DOCUMENT_REJECTED"}` when a scan fails.

**Business logic.** Encrypt the PAN number with an application key (envelope encryption, KMS or env master key) into `doer_profiles.pan_encrypted` and set `pan_last4`. Name consistency: compare the payout account holder name (DO-006) with the profile name and flag mismatches for QQD (the PRD QQD check: "account name matches"). Place it in the QQD verification queue (PRT-014). Status SUBMITTED. Never return document URLs to the doer. **Needs Product Decision:** the selfie (DL collects it "for their profile"). The PRD does not require it, so the field is optional and is deleted with the other documents.

**Acceptance criteria.** Documents are unreadable through any doer endpoint. Submission without payout details is rejected. The status moves to SUBMITTED and appears in the QQD queue.

**Testing.** E2E. Encryption round-trip unit test. A test that the doer cannot GET the documents.

---

## DO-006 · Payout methods (UPI and bank) with verification, OTP change and 24h hold

| Field | Value |
|---|---|
| Module | Dolancer / Payouts |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §10.4 step 1, §10.7 Method (RazorpayX to verified bank or UPI), §11.1 Bank check, §17.3 `payout_method`, `payout_details_encrypted` (INTERNAL), NFR-020. The frontend-specified security rules (OTP, 24h hold, one per type) come from DL `features/payouts/api.ts` and the handoff §6 and do not conflict with the PRD. |
| Frontend | DL `features/payouts/PayoutsPage.tsx`, `features/payouts/AddMethodDialog.tsx`, `features/payouts/api.ts` (`fetchPayoutMethods`, `checkPayoutAccount`, `sendPayoutCode`, `savePayoutMethod`, `makePrimaryMethod`), `features/verification/api.ts` (`setPayoutMethod`) |
| Dependencies | PO-002 (RazorpayX client), AUTH-001 (code delivery), FND-007 |

**APIs.**
1. `GET /api/v1/doer/payout-methods`:
```json
[ { "id": "pm_1", "kind": "upi", "label": "jane***@okhdfc", "last4": null, "holderName": "JANE DOE", "primary": true, "activeFrom": null }, { "id": "pm_2", "kind": "bank", "label": "HDFC Bank", "last4": "4321", "holderName": "JANE DOE", "primary": false, "activeFrom": "2026-12-02T10:00:00Z" } ]
```
2. `POST /api/v1/doer/payout-methods/check` with `{ "kind": "upi", "vpa": "jane@okhdfc" }` or `{ "kind": "bank", "accountNumber": "123456789012", "ifsc": "HDFC0001234", "holderName": "Jane Doe" }` returns `200 { "holderName": "JANE DOE", "matchesProfile": true, "matchesPan": null }`. It uses a RazorpayX fund-account validation (UPI VPA lookup, or a bank ₹1 penny drop). Errors: 400 format (UPI `^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$`, account `^\d{9,18}$`, IFSC `^[A-Z]{4}0[A-Z0-9]{6}$`); 422 `{"code":"ACCOUNT_NOT_FOUND"}`; 429.
3. `POST /api/v1/doer/payout-methods/code` returns `204`. It sends a 6-digit code to the doer's verified **email** (and phone when SMS is available; **Needs Verification**: DL says phone, but this backend has no SMS provider and the PRD lists no SMS provider), with a 10 min expiry, a 60 s cooldown and 5 attempts.
4. `POST /api/v1/doer/payout-methods` with `{ "kind": "bank", "accountNumber": "…", "ifsc": "…", "holderName": "…", "code": "123456", "replaces": "pm_2" | null }` returns `201` with the method (masked).
5. `POST /api/v1/doer/payout-methods/:id/primary` returns `200`.

**Business logic.**
1. At most one method per kind. `replaces` is required to change an existing one of that kind.
2. The raw VPA or account number is **never stored**. Create the RazorpayX contact plus fund account, then store only `provider_fund_account_id`, the masked display, the bank name (from IFSC), `holder_name` and a `bank_hash = HMAC(account+ifsc)` for blacklist and referral dedupe (PRD §10.9, §12.3). `payout_details_encrypted` holds the fund-account reference only.
3. `active_from = now + 24h` unless it is the doer's first method (DL `HOLD_HOURS`). Payouts use only methods past `active_from` (PO-001).
4. Email the doer on every add, replace or primary change ("Your payout details changed").
5. Blacklist check on `bank_hash`. A match returns 403 `{"code":"BLOCKED"}`.
6. Audit `PAYOUT_METHOD_CHANGED`.

**Database changes.** `payout_methods(id, doer_id, kind, provider_contact_id, provider_fund_account_id, display_label, last4, bank_name, holder_name, bank_hash, is_primary, active_from, created_at, replaced_at)` with a unique `(doer_id, kind) where replaced_at is null`.

**Acceptance criteria.** The raw account number is absent from the DB (grep test on a fixture). A new method waits 24h before receiving money. A wrong code fails.

**Testing.** E2E with the RazorpayX sandbox mocked. A hold-window test.

---

## DO-007 · Project offers: list, accept and decline (with cap, verification and terms reconfirmation)

| Field | Value |
|---|---|
| Module | Dolancer / Offers |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.1 step 16, §10.5 Project offer, §18.4 `GET /api/doer/offers`, `POST …/accept`, `POST …/decline`, FR-DO-006/008/009/011/018, BR-021/022/023, AC-18, §16.3 |
| Frontend | DL `features/pool/PoolPage.tsx`, `PoolCard.tsx`, `ClaimDrawer.tsx`, `api.ts` (`fetchPool`, `claimProject`), `features/dashboard/OffersCard.tsx`, `features/dashboard/api.ts` (`fetchPoolPreview`), `features/messages/OfferBubble.tsx` |
| Dependencies | PRT-004, PRT-005, DO-003, DO-005, FND-003 |

**APIs.**
1. `GET /api/v1/doer/offers?sort=newest|payout|deadline&cursor=…&limit=20` replaces DL `doer_pool`:
```json
{ "items": [ {
    "id": "pd_1", "category": "design", "discipline": "Design", "subCategory": "logo",
    "partName": "Brand identity", "status": "offered",
    "payoutInrMinor": 1800000, "payoutNote": "Before TDS",
    "brief": "Logo and colour palette for a small bakery…", "answers": [ { "label": "How many deliverables", "value": "3" } ],
    "attachments": [ { "id": "f_77", "fileName": "references.pdf" } ],
    "deadlineUtc": "2026-12-19T18:30:00Z",
    "supervisor": { "firstName": "Priya" },
    "offerExpiresAt": "2026-12-01T14:00:00Z",
    "requiredTraining": [],
    "createdAt": "…"
  } ], "nextCursor": null }
```
Never includes the client price, client identity, margin, other doers' payouts or the original brief (FR-DO-011, BR-001).
2. `GET /api/v1/doer/offers/:id` returns the same item, or 404 if not offered to the caller. Withdrawn or expired offers return `{ "status": "withdrawn" | "expired" }` so the DL "no longer available" state is honest.
3. `POST /api/v1/doer/offers/:id/accept` with `{ "acceptIpAndConfidentiality": true, "termsVersion": "dolancer-project-terms-2026-11" }` returns `200 { "projectId": "p_9a…", "status": "accepted", "workingLinkReady": false, "activeProjects": 2 }`.
4. `POST /api/v1/doer/offers/:id/decline` with `{ "reason": "Deadline too tight" }` (optional, ≤500) returns `200 { "status": "declined" }`.
5. `GET /api/v1/doer/offers/:id/attachments/:fileId` returns a signed URL (redacted files only).

Accept errors: 400 when `acceptIpAndConfidentiality` is not true; 404; 410 `{"code":"OFFER_EXPIRED"}`; 410 `{"code":"OFFER_WITHDRAWN"}`; 422 `{"code":"NOT_VERIFIED"}`; 422 `{"code":"ACCOUNT_SUSPENDED"}`; 422 `{"code":"AT_CAPACITY","activeProjects":3}` (AC-18); 409 `{"code":"ALREADY_RESPONDED"}`.

**Business logic (accept, transaction with `FOR UPDATE` on the doer profile):**
1. Check the offer is OFFERED and unexpired, the doer is VERIFIED and ACTIVE.
2. Cap: if the doer has no other ACCEPTED part on this project, require `active_project_count < cap` (3). A second part on the same project consumes no extra slot (FR-DO-009).
3. Set ACCEPTED, `accepted_at` and `terms_accepted_at` (per-project reconfirmation, FR-DO-018, with `terms_acceptances` row `document='project-ip-nda'`, `version`, `project_id`). Increment the count and apply the auto-busy rule (DO-003).
4. Update `projects.expected_doer_cost_inr_minor` to the sum of accepted payouts and recompute the projected margin.
5. Cancel this offer's expiry jobs.
6. Chat: the expert joins the client channel automatically (`ChatAccessService` already grants access on ACCEPTED). Post system message "A [discipline] expert has been allotted to your project" (first doer) or "A [discipline] expert has joined your project" (additional) (§13.3). Notify the client `expert_assigned` (in-app, WhatsApp, push) and the supervisor (in-app).
7. Audit `OFFER_ACCEPTED`.

**Decline:** status DECLINED, reason stored, no penalty (PRD §10.5), notify the supervisor, and increment the failed-offer count for the open-pool unlock (PRT-004). Training is **never** checked at accept (BR-022; replaces the Supabase RPC behaviour, Conflict C-9). Project-specific training only blocks start (PRT-013).

**Acceptance criteria.** AC-18. A doer with 3 projects cannot accept a 4th. A multi-doer project counts once. An unverified doer receives no offers and cannot accept.

**Testing.** E2E accept, decline, expire and withdraw. A concurrency test (two accepts racing at the cap boundary give exactly one success).

---

## DO-008 · Open pool listings and claims (fallback)

| Field | Value |
|---|---|
| Module | Dolancer / Offers |
| Priority | Medium (P1) |
| Status | Not Started |
| PRD reference | §6.4 step 4 (first qualified claim wins; doer sees pay and brief before claiming), §11.2 Open pool, FR-SV-008 |
| Frontend | DL `features/pool/PoolPage.tsx` (can show a second "Open pool" section) |
| Dependencies | PRT-004, DO-007 |

**APIs.**
- `GET /api/v1/doer/pool` returns listings whose discipline is in the doer's fields, for VERIFIED doers whose availability is not `away`. Same item shape as an offer without `offerExpiresAt`, with `poolListingId`.
- `POST /api/v1/doer/pool/:listingId/claim` with `{ "acceptIpAndConfidentiality": true, "termsVersion": "…" }` returns `200` like accept.

Errors: 409 `{"code":"ALREADY_CLAIMED"}` when someone else won; 422 for the same eligibility errors as DO-007.

**Business logic.** An atomic claim: `UPDATE pool_listings SET claimed_by=… WHERE id=… AND claimed_by IS NULL` then create the ACCEPTED `project_doers` row with `source = OPEN_POOL`. "Qualified" means the discipline matches, the doer is verified and under the cap. **Needs Verification:** whether level or rating minimums apply (the PRD says only "qualified verified doer").

**Acceptance criteria.** Exactly one claimant wins under concurrency.

**Testing.** A concurrency test with 10 parallel claims.

---

## DO-009 · Doer projects and lifecycle (list, detail, start, stage note, submit)

| Field | Value |
|---|---|
| Module | Dolancer / Work |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.1 steps 19 and 20, §10.5 Doing the work, §18.4 `GET /api/doer/projects`, `POST …/start`, `POST …/submit`, FR-DO-010/011/012, BR-001, AC-19 |
| Frontend | DL `features/work/WorkPage.tsx`, `WorkCard.tsx`, `WorkbenchPage.tsx`, `LifecycleActions.tsx`, `WorkingLinkCard.tsx`, `api.ts` (`fetchProjects`, `fetchProject`, `startWork`, `submitForReview`, `setProgress`), `features/dashboard/WorkList.tsx`, `UpNextCard.tsx`, `WeekCard.tsx`, `TaskPeek.tsx`, `features/calendar/events.ts` |
| Dependencies | DO-007, PRT-006, PRT-008, PRT-013, PRJ-001 |

**APIs.**
1. `GET /api/v1/doer/projects?bucket=active|closed&cursor=&limit=50`. `active` covers parts in ACCEPTED where the project is `in_progress`, `in_review` or `delivered`. `closed` covers COMPLETED, REMOVED and cancelled projects.
```json
{ "items": [ {
  "id": "pd_1", "projectId": "p_9a…", "category": "design", "discipline": "Design", "partName": "Brand identity",
  "doerStatus": "not_started|in_progress|submitted|changes_requested|awaiting_client|approved|cancelled|removed",
  "projectStatus": "in_progress",
  "workingLink": "https://docs.google.com/…", "workingLinkReady": true,
  "started": false, "startedAt": null,
  "stageNote": "Drafting concepts", "progressPercent": 40,
  "qcBounceCount": 1, "lastBounceReason": "Colours off-brand",
  "revisionCount": 1, "revisionReason": "Client asked for brand green",
  "payoutInrMinor": 1800000, "payoutStatus": "pending|queued|sending|paid|withheld|failed",
  "brief": "…", "deadlineUtc": "…", "supervisor": { "firstName": "Priya" }, "client": { "label": "Client" },
  "requiredTraining": [ { "moduleId": "tm_3", "title": "…", "completed": false } ],
  "createdAt": "…", "updatedAt": "…" } ], "nextCursor": null }
```
`doerStatus` gives the doer-facing mapping (DL `lib/status.ts`) so the UI no longer interprets raw project statuses.
2. `GET /api/v1/doer/projects/:projectDoerId` returns one item (404 when not the caller's).
3. `POST /api/v1/doer/projects/:projectDoerId/start` returns `200 { "started": true, "startedAt": "…" }`. Errors: 422 `{"code":"WORKING_LINK_REQUIRED"}` (FR-DO-012, AC-19); 422 `{"code":"PROJECT_TRAINING_REQUIRED","modules":[…]}` (PRT-013); 409 when already started; 422 when the project is not `in_progress`.
4. `PUT /api/v1/doer/projects/:projectDoerId/stage-note` with `{ "note": "Drafting concepts", "percent": 40 }` returns `200`. This is the doer's simple stage note (PRD §10.5 "Progress"). It is **staff-only**, and the supervisor decides what the client sees (PRT-007). It replaces DL `set_project_progress`, which today writes the client-visible percent.
5. `POST /api/v1/doer/projects/:projectDoerId/submit` with `{ "note": "All three concepts are in the doc" }` returns `200 { "doerStatus": "submitted" }`. It marks this part `submitted_at`. **When all accepted parts are submitted**, the project transitions `IN_PROGRESS` to `IN_REVIEW` (PRJ-001) and enters the supervisor QC queue (SLA 4h). Errors: 422 when not started; 409 when already submitted.
6. `POST /api/v1/doer/projects/:projectDoerId/working-link` is **removed** (Conflict C-8). The DL `setWorkingDoc` call must go; the doer cannot set it.

**Business logic.** The redacted brief only (PRT-005). Never the client price, client identity or margin (FR-DO-011). The working link is returned only to the assigned doer whose part it is. Bounce (PRT-008) sets `doerStatus = changes_requested` and clears `submitted_at`. A client revision (PRJ-006) sets `changes_requested` with `revisionReason`. Notifications on start: supervisor in-app ("work started").

**Database changes.** `project_doers` add `started_at`, `submitted_at`, `stage_note`, `stage_percent`, `stage_updated_at`.

**Acceptance criteria.** AC-19. A multi-doer project reaches `in_review` only when all parts are submitted. The leak test covers these endpoints.

**Testing.** E2E. Multi-part submit. Leak test.

---

## DO-010 · Earnings: balances, payout history, statements and TDS certificates

| Field | Value |
|---|---|
| Module | Dolancer / Earnings |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §10.3 Earnings, §10.7 (Available, Pending, Lifetime, TDS, certificate, statement; no escrow word), §18.4 `GET /api/doer/earnings`, FR-DO-013/014/017, BR-025, AC-17 |
| Frontend | DL `features/earnings/api.ts` (`fetchEarningsSummary`, `fetchLedger`), `features/payouts/PayoutsPage.tsx` / `api.ts` (`fetchPayouts`), `features/dashboard/FinanceCards.tsx`, `PaidChart.tsx`, `StatCards.tsx`, `lib/fy.ts`; handoff §2 |
| Dependencies | PO-001, PO-002, PO-004 |

**APIs.**
1. `GET /api/v1/doer/earnings?fy=2026-27`:
```json
{
  "balances": { "availableInrMinor": 1800000, "pendingInrMinor": 950000, "lifetimePaidInrMinor": 12400000, "pendingExplanation": "Earned on delivered work. Clears when the client approves, or 14 days after delivery." },
  "fy": { "label": "2026-27", "grossInrMinor": 13200000, "tdsInrMinor": 1320000, "netInrMinor": 11880000, "tdsThresholdCrossed": true },
  "payouts": [ { "id": "po_1", "projectId": "p_9a…", "projectLabel": "Design · Brand identity", "grossInrMinor": 1800000, "tdsInrMinor": 180000, "netInrMinor": 1620000, "status": "paid", "method": { "kind": "upi", "label": "jane***@okhdfc" }, "utr": "412345678901", "approvedAt": "…", "settledAt": "…", "kind": "project|referral_bonus" } ],
  "nextCursor": null
}
```
Payout `status` is in `queued|sending|paid|failed|rerouted|withheld` (DL `PayoutStatus` plus `withheld`, PRD liability). Gross, TDS and net are shown separately on every row (BR-025).
2. `GET /api/v1/doer/earnings/statements/:fy` returns a signed URL to a PDF earnings statement for the FY (PRD §10.7 "Statement").
3. `GET /api/v1/doer/earnings/tds-certificates` returns `[ { "fy": "2026-27", "quarter": "Q3", "available": true, "url": "…" } ]` (quarterly Form 16A, uploaded by QQD through AX-008 or generated; **Needs Verification** on the generation path, since TDS certificates come from the TRACES portal in practice and the expected backend action is to upload and store them).

**Business logic.** Pending = the sum of accepted payouts on `delivered` projects not yet approved or released. Available = payouts QUEUED or FAILED (cleared, ready to pay) plus unpaid referral bonuses. Lifetime = sum of PAID net (**Needs Verification**: PRD "Total paid to date"; this design shows net paid and the FY block shows gross). Never use the word "escrow" (FR-DO-017).

**Acceptance criteria.** AC-17 visible to the doer (gross, TDS, net per row and cumulative FY). Balances reconcile with the `payouts` and `project_doers` totals.

**Testing.** Fixture-based balance tests across states. An FY boundary test (31 March and 1 April IST).

---

## DO-011 · Levels, ratings and progression

| Field | Value |
|---|---|
| Module | Dolancer / Levels |
| Priority | High |
| Status | Not Started (Conflict C-10: DL renders the Supabase 2-tier ladder) |
| PRD reference | §10.6, §10.10, §12.2 NOTE, FR-DO-015, §16.3 "Level up" |
| Frontend | DL `features/profile/ProfilePage.tsx` (`fetchRating`, level bar L1/L2/L3), `features/dashboard/StatCards.tsx` |
| Dependencies | PRJ-008, PRT-011, FND-006 |

**API.** `GET /api/v1/doer/level`:
```json
{ "level": 1, "cutPct": 35, "projectsCompleted": 7, "averageRating": 4.3, "ratingsCount": 9,
  "next": { "level": 2, "cutPct": 45, "projectsNeeded": 3, "minRating": 4.0, "ratingMet": true },
  "underReview": false,
  "recentRatings": [ { "projectLabel": "Design · Logo", "stars": 5, "source": "client|supervisor", "dimension": "overall", "at": "…" } ] }
```
**Business logic (job `level-recalc`, triggered on approval or rating and nightly).** Promote when `projects_completed >= minProjects` **and** `average_rating >= 4.0` (FR-DO-015). It takes effect on the next offer (PRD §10.6; existing offers keep their amounts). If the average is below 4.0, do not advance and set `review_flag` (supervisor review). Demotion: if the average over the last 10 projects is below 3.5, flag for review. QQD decides the demotion through `POST /api/v1/portal/doers/:id/level` with `{ "level": 1, "reason": "…" }` (QQD only, audited). The cap is 55%. Notify `level_up`. Thresholds come from config (C-10 resolved to the PRD ladder).

**Acceptance criteria.** A doer with 10 projects and 4.0 becomes L2. 10 projects and 3.9 stays L1 and is flagged.

**Testing.** Unit progression table tests.

---

## DO-012 · Doer referrals (code, invitees, bonus and fraud controls)

| Field | Value |
|---|---|
| Module | Dolancer / Referrals |
| Priority | Medium (P1) |
| Status | Not Started |
| PRD reference | §10.9, §15.2, §18.4 `GET /api/doer/referrals`, FR-DO-016, FR-CR-007, AC-24, §16.3 "Referral bonus earned" |
| Frontend | DL `features/referrals/ReferPage.tsx` (`ensure_invite_code`, `referrals`; link `/sign-up?ref=CODE`; **copy "5% bonus" must change**, C-13) |
| Dependencies | AUTH-002 (`referralCode` at signup), PRJ-005, PO-004 |

**API.** `GET /api/v1/doer/referrals`:
```json
{ "code": "MAYA-7F3K", "link": "https://dolancer.in/sign-up?ref=MAYA-7F3K", "bonusInrMinor": 15000,
  "invitees": [ { "id": "ref_1", "displayName": "R***", "joinedAt": "…", "status": "joined|verified|first_project_approved|bonus_paid|rejected", "bonusInrMinor": 15000, "rejectedReason": null } ] }
```
**Business logic.**
1. Code format: name-derived plus 4 random chars (`MAYA-7F3K`), unique, created lazily and idempotently on the first GET.
2. Attribution at signup (`referralCode` in AUTH-002). Reject self-referral and dedupe on phone, PAN hash (evaluated after verification), `bank_hash` and device fingerprint (any match gives `rejected` with reason `duplicate`).
3. Trigger: the referred doer's **first approved project** (or silent release; **Needs Verification**: PRD says "approved"). Credit `bonusInrMinor` (config, ₹100 to ₹200) to the referrer's available balance as a `payouts` row of kind `REFERRAL_BONUS`, paid with their next payout. It is included in cumulative TDS (§15.2).
4. Invitee display name is masked (privacy).
5. Notify the referrer `referral_bonus_earned`.

**Database changes.** `referrals(id, program DOER|CLIENT, referrer_id, referee_id, code, status, reject_reason, device_fingerprint, created_at, qualified_at, rewarded_at)`. `doer_profiles.referral_code`.

**Acceptance criteria.** AC-24 for doers. Self-referral is rejected. The bonus is issued only after the first approved project.

**Testing.** E2E fraud cases.

---

## DO-013 · Doer training (browse, complete, assessments)

| Field | Value |
|---|---|
| Module | Dolancer / Training |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §10.8, §18.4 `GET /api/doer/training`, FR-DO-007, BR-022, §21.4 `training_completed` |
| Frontend | DL `features/training/TrainingPage.tsx`, `LessonPage.tsx`, `CourseCard.tsx`, `api.ts` (`fetchLessons`, `fetchLesson`, `fetchQuestions`, `gradeLesson`, `markComplete`) |
| Dependencies | PRT-016, PRT-013 |

**APIs.**
1. `GET /api/v1/doer/training` returns `{ "modules": [ { "id": "tm_1", "title": "…", "order": 1, "category": "writing-content", "minutes": 6, "questionCount": 4, "completed": true, "requiredForProjects": [ { "projectDoerId": "pd_1", "label": "Design · Brand identity" } ] } ] }` (published modules with audience doer or both).
2. `GET /api/v1/doer/training/:id` returns `{ "id", "title", "body" (sanitised HTML), "videoUrl", "attachments": [ { "id", "fileName" } ], "completed", "questions": [ { "id", "prompt", "options": [...] } ] }`. **Never** `correctIndex`.
3. `POST /api/v1/doer/training/:id/grade` with `{ "answers": [1,0,2,1] }` returns `200 { "score": 75, "passed": false, "passMarkPct": 80 }`. On pass it records the completion.
4. `POST /api/v1/doer/training/:id/complete` returns `204`. Only for modules with no questions.

**Business logic.** Completion is recorded per doer, per module and per version with a timestamp (PRD §10.8). Training never affects readiness or offer eligibility (DO-004, DO-007).

**Acceptance criteria.** Answers are never exposed. A module with questions cannot be completed without passing.

**Testing.** E2E. A leak test for `correctIndex`.

---

# Module: Payouts (PO)

## PO-001 · Disbursement queue and payout execution with cumulative-FY TDS (QQD)

| Field | Value |
|---|---|
| Module | Payouts |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §4.1 RULE, §6.1 step 25, §11.1 Disbursement, §14.5, §18.5 `POST /api/portal/payouts/:id/execute`, FR-PO-001/002/003/005, FR-SV-003/004, BR-007, BR-008, BR-025, AC-16, AC-17 |
| Frontend | None (Portal); DL consumes the status through DO-010 |
| Dependencies | PRJ-005, PRT-010, DO-006, PRT-014, FND-005, FND-011, PO-002, PO-004 |

**APIs.**
1. `GET /api/v1/portal/payouts?status=queued|failed|sending|paid&page=` (QQD, ADMIN) returns the per-project view:
```json
{ "items": [ {
  "projectId": "p_9a…", "code": "AX-000123", "approvedAt": "…", "trigger": "client_approval|silent_release",
  "clientPayment": { "amountMinor": 4450000, "currency": "INR", "inrMinor": 4450000, "creditsInrMinor": 50000 },
  "payouts": [ { "payoutId": "po_1", "doerCode": "R-1042", "grossInrMinor": 1800000, "tdsInrMinor": 180000, "netInrMinor": 1620000, "fyPaidBeforeInrMinor": 2400000, "method": { "kind": "upi", "label": "jane***@okhdfc", "active": true }, "panOnFile": true, "status": "queued", "liability": null } ],
  "marginInrMinor": 2650000, "reserveInrMinor": 265000, "slaDueAt": "…" } ] }
```
2. `POST /api/v1/portal/payouts/:payoutId/execute` (**QQD only**; ADMIN is also allowed by the §4.2 matrix, "Execute doer payout: QQD Yes, Admin Yes"). Header `Idempotency-Key` required. Body `{ "confirmNetInrMinor": 1620000 }` (QQD confirms the exact net to prevent stale-screen execution). Returns `202 { "payoutId": "po_1", "status": "sending", "providerPayoutId": "pout_…" }`.

Errors: 403 for a SUPERVISOR or other role (AC-16); 404; 409 `{"code":"ALREADY_EXECUTED"}`; 409 `{"code":"AMOUNT_CHANGED","netInrMinor":…}` when the confirmation mismatches; 422 `{"code":"PAN_NOT_ON_FILE"}` (FR-PO-003); 422 `{"code":"NO_ACTIVE_PAYOUT_METHOD"}` (no method past `active_from`); 422 `{"code":"NOT_RELEASABLE"}` unless the project is COMPLETED or `payout_released_at` is set (BR-007); 422 `{"code":"PAYOUT_WITHHELD"}` when the liability decision withholds; 422 `{"code":"APPROVAL_REQUIRED"}` when the amount exceeds `payouts.secondApprovalAboveInrMinor` (DL handoff: "hold payouts above an admin-set amount for a second person"), which then needs `POST …/approve` by a different QQD or ADMIN first.

**TDS computation (in the execute transaction, `FOR UPDATE` on `doer_profiles`):**
1. FY = the Indian FY of the execution date (IST).
2. `cumBefore = fy_paid_total_inr` (gross paid this FY, including referral bonuses, §15.2).
3. `cumAfter = cumBefore + gross`.
4. If `cumAfter <= threshold`: TDS = 0. Otherwise, if `cumBefore <= threshold` (the threshold is crossed now): TDS = `floor(10% × cumAfter) − tdsAlreadyDeductedThisFY` ("deduction applies to the full cumulative amount from that point", PRD §10.7 RULE). Otherwise TDS = `floor(10% × gross)`.
5. Rate, section and threshold come from config `tds` (**Needs Verification**: the threshold value).
6. Net = gross − TDS. Persist on `payouts` and `project_doers` (`tds_amount_inr`, `net_payout_inr`).
7. Update `fy_paid_total_inr` (gross) and `fy_tds_total_inr`.

**Execution.** Call the RazorpayX payout API with `idempotency key = payout id`, the fund account of the active primary method, the amount = net, purpose `payout` and narration "Dolancer payout". Insert `transactions` (PAYOUT) and audit `PAYOUT_EXECUTED` with actor, amount, currency INR, recipient doer id, TDS, project reference and timestamp (PRD §4.1 RULE). Records are **immutable**: corrections are reversal entries only (§11.1 RULE). Margin is finalised (`margin_inr_minor` = net revenue INR − sum of gross doer payouts), and the reserve hold goes through PO-003.

**Database changes.** `payouts(id, project_doer_id null, doer_id, kind PROJECT|REFERRAL_BONUS, gross_inr_minor, tds_inr_minor, net_inr_minor, fy text, status QUEUED|PENDING_APPROVAL|SENDING|PAID|FAILED|REROUTED|WITHHELD|REVERSED, method_id, provider_payout_id, utr, failure_reason, executed_by, executed_at, approved_by, settled_at, created_at)` plus a trigger blocking updates to the amount columns after `executed_at` is set. `doer_profiles.fy_tds_total_inr`, `fy_label`.

**Acceptance criteria.** AC-16. AC-17 (a doer crossing the threshold mid-year has TDS on the cumulative total). Each multi-doer payout is separate with its own TDS. Within the 24h SLA (OPS-001).

**Testing.** A TDS calculator unit table (below, at and crossing the threshold, with a referral bonus). E2E with the RazorpayX mock. Immutability trigger test.

---

## PO-002 · RazorpayX webhook, failure retry and UPI-to-bank reroute

| Field | Value |
|---|---|
| Module | Payouts |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §11.1 Disbursement Failure, §14.5 Failure, §18.6 `POST /api/webhooks/razorpayx`, NFR-017/051/052, §16.3 "Payout sent" |
| Frontend | DL `features/payouts/api.ts` (`Payout.status` sending, paid, failed, rerouted; `utr`), `features/notifications/api.ts` (`payout_released`, `payout_failed`) |
| Dependencies | PO-001, FND-010 |

**API.** `POST /api/v1/webhooks/razorpayx` (Public, signature-verified with `RAZORPAYX_WEBHOOK_SECRET`, idempotent on the event id via `webhook_events`).

**Business logic.**
- `payout.processed`: status PAID, `utr`, `settled_at`. Notify the doer `payout_sent` (in-app, email, push). Update the lifetime balance.
- `payout.failed` / `payout.reversed`: if the method was UPI and the doer has an active bank method, retry **once** to the bank with a new idempotency key and status REROUTED on success (DL handoff §6). Otherwise status FAILED with `failure_reason` from the gateway, put it in the QQD retry queue (the disbursement queue shows failed items), and notify the doer `payout_failed` with a support link. A `transactions` reversal entry. Audit `PAYOUT_FAILED`.
- `POST /api/v1/portal/payouts/:payoutId/retry` (QQD) re-executes a FAILED payout after the doer fixes their method. It is a new provider idempotency key and the same payout row.

**Acceptance criteria.** Duplicate webhooks are processed once. A failed UPI reroutes to the bank once. The failure reason is visible to QQD.

**Testing.** A signature test. Replay test. Reroute test.

---

## PO-003 · Chargeback reserve (10% of margin, 90 days)

| Field | Value |
|---|---|
| Module | Payouts / Ledger |
| Priority | Medium (P1) |
| Status | Not Started |
| PRD reference | §6.1 step 26, §11.1 Reserve, §14.6 Reserve, §17.8 `reserve_entries`, FR-PO-004 |
| Frontend | None |
| Dependencies | PO-001, FND-010, RF-003 |

**Business logic.** When all of a project's payouts are executed (or on approval if there are no doers, for example self-assigned), insert `reserve_entries(project_id, amount_inr_minor = floor(10% × margin), held_at, release_at = approved_at + 90d, released_at null, consumed_by_chargeback_id null)` and a `transactions` RESERVE_HOLD. A daily job releases entries past `release_at` with no chargeback (RESERVE_RELEASE). A chargeback (RF-003) consumes the reserve. Percentages and days come from config. Audit both movements.

**API.** `GET /api/v1/admin/reserve?status=held|released` (ADMIN, QQD read) returns the totals plus entries.

**Acceptance criteria.** The reserve equals 10% of the final margin. It is released automatically after 90 days.

**Testing.** Job test with a fake clock.

---

## PO-004 · Doer earnings ledger and balance transitions

| Field | Value |
|---|---|
| Module | Payouts / Ledger |
| Priority | **Critical** |
| Status | Not Started (`balance_available_inr`, `balance_pending_inr` and `fy_paid_total_inr` columns exist, never written) |
| PRD reference | §10.7 (Available, Pending, Lifetime), §17.3, §12.3 (removed doer balance paid) |
| Frontend | DL `features/dashboard/FinanceCards.tsx` (handoff §2: no pending balance today) |
| Dependencies | PRT-009, PRJ-005, PRT-010, PO-001, RF-002 |

**Business logic (event to balance change, each in the triggering transaction, with an append-only `doer_ledger_entries(id, doer_id, project_doer_id, type, amount_inr_minor, balance_bucket, created_at)`):**

| Event | Pending | Available | Lifetime |
|---|---|---|---|
| Delivered (PRT-009) | + gross | | |
| Revision reopens (PRJ-006) | no change (stays pending; **Needs Verification**) | | |
| Approved or silent release | − gross | + gross | |
| Payout PAID | | − gross | + net |
| Payout FAILED | | stays | |
| Liability WITHHELD or PARTIAL (RF-002) | − withheld part | | |
| Refund before delivery with doer at fault | | | |
| Referral bonus qualified | | + bonus | |

Balances on `doer_profiles` are a cache recomputable from the ledger (nightly reconciliation job, with an alert on mismatch).

**Acceptance criteria.** DO-010 numbers always equal the ledger sums.

**Testing.** A scenario test walking one project through every event.

---

# Module: Refunds and Chargebacks (RF)

## RF-001 · Refund request, Support recommendation and QQD execution

| Field | Value |
|---|---|
| Module | Refunds |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §6.6 Flow F, §9.3 Cancellation (after payment: full refund minus the gateway fee), §11.3 Complaint handling, §14.6, §18.5 `POST /api/portal/refunds/:id/execute`, FR-SV-003, FR-SV-011, FR-CR-005, BR-008, BR-010, §16.2 (refund initiated and completed with credit note) |
| Frontend | AX `pages/SupportDisputesPage.tsx` (client raises it through a ticket; there is **no** refund button, BR-010) |
| Dependencies | SUP-001, SUP-003, PAY-002, PAY-003, RF-002, PO-004, CR-001 |

**APIs.**
1. `POST /api/v1/portal/tickets/:ticketId/refund-recommendation` (SUPPORT, QQD) with `{ "projectId": "p_9a…", "type": "full" | "partial", "amountMinor": 1000000, "currency": "INR", "reason": "Delay beyond committed date", "outcome": "cancel_project" | "continue_project" }` returns `201 { "refundId": "rf_1", "status": "recommended" }`. Support cannot execute (FR-SV-011).
2. `GET /api/v1/portal/refunds?status=recommended|approved|executed|failed` (QQD, ADMIN, SUPPORT read).
3. `POST /api/v1/portal/refunds/:refundId/execute` (**QQD, ADMIN only**). Header `Idempotency-Key`. Body `{ "confirmAmountMinor": 1000000 }`. Returns `202 { "refundId": "rf_1", "status": "processing", "providerRefundId": "rfnd_…" }`.
4. `POST /api/v1/portal/refunds/:refundId/reject` (QQD) with `{ "reason": "…" }`.

Execute errors: 403 for Support or a Supervisor; 409 already executed; 422 `{"code":"REFUND_AFTER_APPROVAL_NOT_ALLOWED"}` when the project is COMPLETED (§14.6 "the refund window closes at approval"); 422 when the amount exceeds the captured minus prior refunds; 422 `{"code":"LIABILITY_DECISION_REQUIRED"}` when a doer had been assigned and RF-002 is not recorded.

**Business logic (execute).**
1. Amount rules: cancelled after payment and before a doer was assigned gives a full refund **minus the gateway fee** (fee from the captured payment's fee field, PAY-002, so `amount = captured − fee`). Otherwise use the QQD-confirmed amount (partial supported).
2. Call the Razorpay refund API (`speed=normal`) and set `refunds.status = PROCESSING`. The `refund.processed` webhook (PAY-002) sets EXECUTED and `transactions` REFUND.
3. Credit note issued automatically (PAY-003).
4. Credits applied to this project are restored (FR-CR-005): `credits_ledger` RESTORE, pro-rata for a partial refund (**Needs Verification**: the PRD says "returned to the balance" without specifying partial handling; this design restores proportionally).
5. If `outcome = cancel_project`: transition to `CANCELLED` with `cancellation_reason = REFUNDED`, cancel open offers, release workspace identities, system message "This task was cancelled", and the refund banner data appears in PRJ-003.
6. Apply the liability decision to doer payouts (RF-002).
7. Notify the client: `refund_initiated` (on execute) and `refund_completed` (on webhook, email with the credit note).
8. Audit `REFUND_EXECUTED` (immutable money log).

**Database changes.** `refunds(id, project_id, ticket_id, type, amount_minor, currency, fee_deducted_minor, reason, outcome, status RECOMMENDED|APPROVED|PROCESSING|EXECUTED|FAILED|REJECTED, recommended_by, executed_by, provider_refund_id, created_at, executed_at)`.

**Acceptance criteria.** Only QQD or Admin can execute. There is no client-facing refund endpoint. Credits come back. The project moves to Cancelled with a reason.

**Testing.** E2E Flow F with mocks. Role matrix.

---

## RF-002 · Liability determination and doer payout outcome

| Field | Value |
|---|---|
| Module | Refunds |
| Priority | High |
| Status | Not Started (`liability_decision` column exists on `project_doers`) |
| PRD reference | §6.6 steps 4 and 7, §11.3 Liability determination |
| Frontend | DL `features/dashboard/*`, `features/payouts/*` (show "payout held" with a reason, from the DL permission matrix edge states) |
| Dependencies | RF-001, PO-001, PO-004 |

**API.** `POST /api/v1/portal/projects/:id/doers/:projectDoerId/liability` (SUPERVISOR owner, QQD) with `{ "decision": "NOT_AT_FAULT" | "PARTIAL" | "AT_FAULT" | "COMPANY_PROCESS_FAILURE", "payoutInrMinor": 900000, "reason": "Output met the brief; client changed requirements" }` returns `200`.

**Rules (PRD §11.3).** NOT_AT_FAULT and COMPANY_PROCESS_FAILURE: paid in full. PARTIAL: `payoutInrMinor` is required and < the agreed amount. AT_FAULT: payout withheld (0). The doer is notified with the reason and a **right of reply** (`POST /api/v1/doer/projects/:projectDoerId/liability-reply` with `{ "message": "…" }`, which creates a doer ticket linked to the project). QQD applies the decision to the payout (`payout_status` RELEASED, PARTIAL or WITHHELD). The extended enum adds `COMPANY_PROCESS_FAILURE` to `LiabilityDecision`. Audit `LIABILITY_DECIDED`.

**Acceptance criteria.** Every refunded project with an assigned doer has a recorded decision before refund execution.

**Testing.** E2E per decision.

---

## RF-003 · Chargeback handling and evidence pack

| Field | Value |
|---|---|
| Module | Refunds |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §14.6 (chargeback: submit brief, chat history, delivery record, approval record, invoice), §12.2 (chargebacks in P&L) |
| Frontend | None |
| Dependencies | PAY-002, PO-003 |

**APIs.**
- The `payment.dispute.*` webhook (PAY-002) creates `chargebacks(id, project_id, provider_dispute_id, amount_minor, currency, reason, status OPEN|EVIDENCE_SUBMITTED|WON|LOST, fee_minor, opened_at, due_by, closed_at)` and alerts QQD and ADMIN.
- `GET /api/v1/portal/chargebacks/:id/evidence` (QQD, ADMIN) generates a ZIP or PDF bundle: the brief, the full client-channel chat export (client view plus held messages marked), the delivery record (`delivered_at`, deliverable list), the approval record (`approved_at`, IP), and the invoice. Returns a signed URL.
- `POST /api/v1/portal/chargebacks/:id/status` with `{ "status": "LOST", "note": "…" }` (QQD). On LOST, consume the reserve (PO-003) and record CHARGEBACK and FEE transactions.

**Acceptance criteria.** The evidence bundle contains all five artefacts.

**Testing.** Bundle content test.

---

# Module: Support and Tickets (SUP)

## SUP-001 · Ticket model rework and requester endpoints (client and doer) with message threads

| Field | Value |
|---|---|
| Module | Support |
| Priority | High |
| Status | Partially Implemented (`/tickets` list, create and get; demo seeding; no messages) |
| PRD reference | §6.6 step 1, §11.3 Ticket sources, Ticket model, SLA, §17.8 `tickets`, FR-SV-012, §21.3 `ticket_created` |
| Frontend | AX `pages/SupportDisputesPage.tsx`, `services/ticketService.ts`, `services/types.ts` (`SupportTicketItem`, statuses Open, Under Investigation, Resolved); DL `features/tickets/TicketsPage.tsx`, `TicketPage.tsx`, `api.ts` (`fetchTickets`, `fetchTicket`, `fetchTicketMessages`, `openTicket`, `replyToTicket`), `topics.ts` |
| Dependencies | FND-008, NT-001, FND-007 |

**Database changes (migration replaces `support_tickets`).**
```
tickets(id, reference text unique  -- 'SUP-000123' from sequence
  source enum CONTACT_FORM|IN_APP|PROJECT_LINK|AUTO_FLAG|DOER_REPORT|SUPERVISOR_ESCALATION,
  brand enum ASSIGNX|DOLANCER,
  category enum GENERAL|BILLING|REFUND_REQUEST|QUALITY_COMPLAINT|DELAY_COMPLAINT|CONDUCT|TECHNICAL|DOER_ISSUE|OTHER,
  priority enum LOW|NORMAL|HIGH|CRITICAL,
  status enum NEW|IN_PROGRESS|AWAITING_REQUESTER|AWAITING_INTERNAL|RESOLVED|CLOSED,
  subject, owner_id null, project_id null, user_id null, requester_email, requester_name,
  resolution text null, first_response_due_at, resolution_due_at, first_responded_at, resolved_at, closed_at, created_at, updated_at)
ticket_messages(id, ticket_id, author_id null, author_role, body, internal bool default false, created_at)
ticket_attachments(... via project_attachments kind TICKET)
```
Migrate existing rows: `Open` to NEW, `Under Investigation` to IN_PROGRESS, `Resolved` to RESOLVED. `issueType` maps to category by keyword, otherwise OTHER.

**APIs (requester; CLIENT or DOER session).**
1. `GET /api/v1/tickets?status=open|closed&page=` returns `{ items: [ { id, reference, subject, category, categoryLabel, status, statusLabel, projectId, projectLabel, createdAt, updatedAt, lastMessageAt } ], total }`.
2. `POST /api/v1/tickets` with `{ "category": "DELAY_COMPLAINT", "subject": "Homepage is late", "body": "The delivery date passed yesterday…", "projectId": "p_9a…", "attachmentIds": [] }` returns `201 { "id": "t_1", "reference": "SUP-000123", "status": "new", "message": "Thanks. Your reference is SUP-000123. Support will reply within 2 hours." }`.
3. `GET /api/v1/tickets/:id` returns the ticket plus `messages` (non-internal only), each with `authorLabel` of `You | Support` (never a staff name; PRD §4.3 "Support").
4. `POST /api/v1/tickets/:id/messages` with `{ "body": "…", "attachmentIds": [] }` returns `201`. A reply from the requester moves AWAITING_REQUESTER to IN_PROGRESS.

**Business logic.**
1. Category list per surface: AssignX maps its UI options (Timeline & Milestone Delay to DELAY_COMPLAINT, Quality of Deliverables to QUALITY_COMPLAINT, Supervisor Communication to GENERAL, Scope Disagreement to QUALITY_COMPLAINT, Billing or Invoicing Issue to BILLING) plus REFUND_REQUEST, TECHNICAL and OTHER. Dolancer maps payout to DOER_ISSUE (billing sub-type), quality to DOER_ISSUE (project), account to TECHNICAL and general to OTHER. Return `categoryLabel` per brand. The frontends must adopt the PRD list (C-17).
2. Priority defaults: REFUND_REQUEST and CONDUCT get HIGH (PRD §11.3). Others get NORMAL.
3. SLA due times from config per priority (Critical 30m/4h, High 2h/24h, Normal 8h/3d, Low 24h/7d).
4. `projectId` must belong to the requester (a client owns it, or a doer has a part on it). Otherwise 404. A doer ticket never shows client info.
5. Status labels per surface: the client sees `new/in_progress` as "Open", "Waiting on you" and "Resolved". The doer sees DL's `open/pending/resolved/closed`.
6. Notify Support (in-app, plus a critical push) on create. Notify the requester on staff reply (in-app, email).
7. Remove demo seeding (FND-008).

**Errors.** 400 (subject 5 to 150, body 10 to 5000); 404; 429 (support-create policy); 422 when replying to CLOSED.

**Acceptance criteria.** Every ticket has a reference, category, priority and status (FR-SV-012). Doer and client both get threads. Internal notes are never returned to requesters.

**Testing.** E2E per surface. A test that internal messages are hidden.

---

## SUP-002 · Public contact form (AssignX and Dolancer)

| Field | Value |
|---|---|
| Module | Support |
| Priority | High (contact page is P0) |
| Status | Not Started |
| PRD reference | §7.7 Contact page, §23.3 Dolancer contact, §11.3 Ticket sources (contact form), NFR-019 |
| Frontend | DL `features/marketing/ContactForm.tsx` (currently creates a ticket when signed in, or falls back to `mailto`), `features/marketing/ContactPage.tsx`; AX (no contact page yet) |
| Dependencies | SUP-001, FND-004, FND-007 |

**API.** `POST /api/v1/public/contact` (Public; signed-in users are also accepted and get prefilled data plus a project selector)
Request (multipart or JSON):
```json
{ "brand": "assignx", "name": "Jane Doe", "email": "jane@acme.com", "subject": "existing_project", "message": "I can't find my invoice…", "projectId": null, "attachment": "<file, optional>", "website": "" }
```
Subjects: AssignX `general|existing_project|billing|refund_request|report_problem|partnership|press|other`. Dolancer `payout|verification|my_project|level_rating|account_access|report_problem|other` (PRD §23.3).
Success `201`: `{ "reference": "SUP-000124", "message": "Thanks. We'll reply to jane@acme.com." }`.
Errors: 400 fields (name 2 to 80, email, message 10 to 5000, one attachment ≤25MB); 429 (3 per hour per IP plus a duplicate guard: the same email and message hash within 5 min returns the original reference); `website` is a honeypot, and a non-empty value returns 201 with a fake reference and no ticket.

**Business logic.** Create a ticket with source CONTACT_FORM, the brand, the category from the subject mapping (refund_request to REFUND_REQUEST HIGH), and link to a user if the email matches an existing account of that brand's role. When signed in, link `user_id` and an optional `projectId` (ownership checked). Send an acknowledgement email with the reference.

**Acceptance criteria.** Success returns a reference (PRD §7.7). Rate limiting is enforced. The honeypot works.

**Testing.** E2E. Rate-limit test.

---

## SUP-003 · Portal ticket management, internal notes, SLA and Support in the client thread

| Field | Value |
|---|---|
| Module | Support / Portal |
| Priority | High |
| Status | Not Started |
| PRD reference | §11.3 (all), §18.5 `GET,POST /api/portal/tickets`, FR-SV-011/012, §4.3 (Support label only within a complaint thread) |
| Frontend | None (Portal) |
| Dependencies | SUP-001, PRT-001, FND-002, chat module |

**APIs (SUPPORT, QQD; ADMIN read).**
1. `GET /api/v1/portal/tickets?status=&priority=&category=&owner=me|unassigned|any&brand=&q=&page=` returns queue rows with `slaState` (first response and resolution).
2. `GET /api/v1/portal/tickets/:id` returns the full ticket, all messages including internal notes, the linked project summary (staff view), the linked user summary and the related flags and refunds.
3. `PATCH /api/v1/portal/tickets/:id` with `{ "ownerId": "u_sup1", "priority": "HIGH", "status": "AWAITING_REQUESTER", "category": "QUALITY_COMPLAINT" }`.
4. `POST /api/v1/portal/tickets/:id/messages` with `{ "body": "…", "internal": false }`. Internal notes are never visible to the requester (PRD §11.3).
5. `POST /api/v1/portal/tickets/:id/resolve` with `{ "resolution": "Issued free revision; client confirmed." }`. A resolution is required (FR-SV-012). It sets RESOLVED and auto-closes after 7 days without a reply (**Needs Verification**; the PRD lists Closed with no rule).
6. `POST /api/v1/portal/tickets` (SUPPORT, SUPERVISOR) creates an internal escalation ticket (source SUPERVISOR_ESCALATION).
7. Joining the client thread: Support already posts as "Support" through `POST /projects/:id/messages` (chat policy allows SUPPORT to write to the client channel). Add a guard: Support may post in a project's client channel only when an open ticket links to that project (PRD §4.3 "Only within a complaint thread"). Otherwise 403.

**Business logic.** The first staff non-internal reply sets `first_responded_at`. SLA breaches raise alerts (OPS-001). Support cannot call any money endpoint (FND-002 matrix). Complaint paths (§11.3): helper actions link to existing endpoints (grant an extra free revision: `POST /api/v1/portal/projects/:id/revisions/grant` (SUPPORT, QQD) increments the free allowance by 1 for that project; refund recommendation: RF-001; conduct escalation: `POST /api/v1/portal/tickets/:id/escalate-conduct` notifies QQD for warning, suspension or removal through AX-005).

**Acceptance criteria.** Support has read access to all projects and chat (already true in chat) and cannot move money. Every closed ticket has a resolution.

**Testing.** E2E role matrix. SLA timer tests.

---

# Module: Client Credits and Referrals (CR)

## CR-001 · Client credits balance, referral code and ledger

| Field | Value |
|---|---|
| Module | Credits |
| Priority | High |
| Status | Partially Implemented (`client_profiles.credit_balance_inr`, `referral_code`, `referred_by` columns only) |
| PRD reference | §9.1 Credits nav, §9.5 Credits section, §15.1, §17.8 `credits_ledger`, §18.3 `GET /api/credits`, FR-CR-001 |
| Frontend | AX (no credits page yet; PRD §9.1 requires one) |
| Dependencies | FND-011 |

**API.** `GET /api/v1/credits` (CLIENT)
```json
{ "balanceInrMinor": 50000, "displayBalance": { "amountMinor": 50000, "currency": "INR" },
  "referral": { "code": "AX-9K2LQ1", "link": "https://assignx.com/?ref=AX-9K2LQ1", "rewardInrMinor": 50000 },
  "earned": [ { "id": "cl_1", "amountInrMinor": 50000, "reason": "referral_referrer", "createdAt": "…" } ],
  "redeemed": [ { "id": "cl_2", "amountInrMinor": 20000, "projectCode": "AX-000123", "createdAt": "…" } ] }
```
**Database changes.** `credits_ledger(id, client_id, type EARN_REFERRER|EARN_REFEREE|REDEEM_PENDING|REDEEMED|RELEASED|RESTORED|ADJUSTMENT, amount_inr_minor (signed), project_id null, referral_id null, reason, created_at, created_by)`. The balance is derived (cached on the profile and reconciled nightly). Credits never expire, are non-transferable and have no cash value (PRD §15.1). There is **no purchase endpoint** (FR-CR-001).

**Acceptance criteria.** The balance equals the ledger sum. There is no way to buy credits.

**Testing.** Ledger arithmetic tests.

---

## CR-002 · Client referral attribution, credit issuance and fraud controls

| Field | Value |
|---|---|
| Module | Credits |
| Priority | High |
| Status | Not Started |
| PRD reference | §15.1 (amount configurable, trigger, fraud controls), FR-CR-002/006, AC-24, §16.2 "Credits earned" |
| Frontend | AX landing (`?ref=` capture), submission contact step (SUB-004 `referralCode`) |
| Dependencies | SUB-004, PRJ-005, PAY-001, CR-001, AX-006 |

**Business logic.**
1. Capture: `referralCode` on SUB-004 or AUTH-002 creates `referrals` (program CLIENT, status PENDING).
2. Self-referral rejected at capture when the referee's email, phone or device fingerprint matches the referrer (FR-CR-006). Status REJECTED, no error shown to the user (they still sign up).
3. Trigger: the referee's **first project paid and approved** (PRD §15.1). On PRJ-005 approval, if it is the referee's first COMPLETED project, issue `EARN_REFERRER` and `EARN_REFEREE` (amount from config `credits.referralAmountInrMinor`, **Needs Verification**: no default in the PRD) and notify both (`credits_earned`: in-app, email).
4. Velocity: more than 5 referrals converting in 30 days flags the referrer (`review_flag`) and holds further issuance pending ADMIN review.
5. Shared payment instrument: on capture (PAY-002), compare the Razorpay card fingerprint or VPA hash. If multiple accounts pay with the same instrument, flag both for review (PRD §15.1).
6. Audit `CREDITS_ISSUED`.

**API.** `GET /api/v1/admin/referrals/flags` (ADMIN) and `POST /api/v1/admin/referrals/:id/decision` with `{ "decision": "approve"|"reject", "reason": "…" }`.

**Acceptance criteria.** AC-24 (self-referral rejected; issued only after the first approved project).

**Testing.** E2E fraud matrix.

---

# Module: Notifications (NT)

## NT-001 · Notification engine and in-app API aligned to both frontends

| Field | Value |
|---|---|
| Module | Notifications |
| Priority | **Critical** |
| Status | Partially Implemented (in-app list, read and read-all; no dispatch; demo seeding) |
| PRD reference | §16.1 to §16.5, §17.8 `notifications`, FR-NT-001/005/006/009, BR-003 |
| Frontend | AX `services/notificationService.ts`, `pages/NotificationsPage.tsx`, `components/layout/Topbar.tsx` (`category`, `title`, `message`, `isRead`, `actionRoute`); DL `features/notifications/api.ts` (`template_type`, `deep_link`, `read_at`; TEMPLATES map), `NotificationsPage.tsx`, `PopupStack.tsx`, `useNotificationPopups.ts` |
| Dependencies | PRJ-001 (outbox), NT-002, NT-003, NT-004, NT-006 |

**Missing work.**
1. `NotificationService.dispatch(event, recipients, data)` consumes `domain_events` and maps each event to a template key and channels from the matrices (§16.2 client, §16.3 doer). Staff alerts go in-app.
2. Templates: client templates are AssignX-branded, doer templates Dolancer-branded, rendered server-side from a template registry (`src/modules/notifications/templates/{brand}/{key}.ts`) with the copy rules (§16.4). A unit test asserts no template interpolates doer names, payout or margin into client templates.
3. Per-event, per-channel dedupe: a unique `(event_id, user_id, channel)` in `notification_deliveries` (FR-NT-006).
4. Delivery log: `notification_deliveries(id, notification_id, channel IN_APP|EMAIL|WHATSAPP|PUSH, status QUEUED|SENT|FAILED|SKIPPED, provider_ref, error, attempted_at)` (FR-NT-009).
5. Opt-outs from NT-006. In-app is always written.
6. Rework the `notifications` table: add `event_type` (template key), `deep_link`, `read_at`, `data jsonb`, `brand`. Keep `title`, `message` and `category` (computed from the template) for AX.

**API changes.**
- `GET /api/v1/notifications?category=&unread=&page=&limit=` returns both shapes during migration:
```json
{ "notifications": [ { "id": "n_1", "type": "quote_ready", "category": "payments", "title": "Your quote is ready", "message": "Your quote is ready for Landing page for my bakery.", "projectId": "p_9a…", "projectTitle": "…", "deepLink": "/projects/p_9a…", "actionRoute": "/projects/p_9a…", "isRead": false, "readAt": null, "createdAt": "…" } ], "unreadCount": 3, "total": 12, "page": 1, "limit": 20 }
```
- `PATCH /api/v1/notifications/:id/read` and `PATCH /api/v1/notifications/read-all` (existing; also set `read_at`).
- The real-time push `notification:new` on the user room (PRJ-011) replaces DL's 60 s polling.

**Event catalogue (minimum, from §16.2 and §16.3):** client `task_submitted, quote_ready, quote_updated, quote_expiring, payment_confirmed, expert_assigned, progress_update, message_new, delivered, approval_reminder_d3, approval_reminder_d7, completed, flag_acknowledged, refund_initiated, refund_completed, credits_earned`. Doer `offer_new, offer_expiring, working_link_ready, message_new, revision_requested, project_approved, payout_sent, payout_failed, level_up, verification_approved, verification_rejected, referral_bonus_earned`. Staff `queue_item` (quote, assignment, QC, disbursement, refunds, tickets), `sla_breach`, `held_message`.

**Acceptance criteria.** Every matrix row fires the right channels in an e2e harness with mock providers. One event gives one message per channel.

**Testing.** A matrix-driven test table. A template copy-rule test.

---

## NT-002 · Email delivery through Resend

| Field | Value |
|---|---|
| Module | Notifications |
| Priority | **Critical** |
| Status | Not Started |
| PRD reference | §3.1 (email via Resend), §14.3 (receipt emailed), §16.1, §16.2 ("Yes with invoice", "Yes with credit note") |
| Frontend | None |
| Dependencies | NT-001, PAY-003 |

**Missing work.** A Resend client (`RESEND_API_KEY`), two sender identities (`AssignX <no-reply@assignx.com>`, `Dolancer <no-reply@dolancer.in>`), HTML plus text templates, attachments (invoice and credit note PDFs from PAY-003), a bounce and complaint webhook `POST /api/v1/webhooks/resend` (signature-verified) that marks `users.email_bounced_at` and stops non-transactional email. Retries with backoff through FND-010. OTP emails (AUTH-001) use the same client.

**Acceptance criteria.** A test email is sent in staging. The invoice is attached on `payment_confirmed`.

**Testing.** Provider mock tests. Webhook signature test.

---

## NT-003 · WhatsApp Business notifications (template-only) with email fallback

| Field | Value |
|---|---|
| Module | Notifications |
| Priority | High |
| Status | Not Started |
| PRD reference | §16.1 RULE (compulsory number, separate consent), §16.5 (templates only; no phone: skip; failure: silent email fallback), FR-NT-004, §25.2 (template approval pre-launch) |
| Frontend | None |
| Dependencies | NT-001, NT-006 |

**Missing work.** A WhatsApp Business API client (provider **Needs Verification**: Meta Cloud API or a BSP). A registry mapping template key to approved template name plus parameter order. **Never free-form outbound.** Skip if there is no number or the user opted out. On a send failure or an undelivered status webhook, send the email instead (if email is not already a channel for that event) without telling the client. A status webhook `POST /api/v1/webhooks/whatsapp`. Client templates only (the doer matrix has no WhatsApp column).

**Acceptance criteria.** A failure falls back to email. Opted-out users receive nothing on WhatsApp.

**Testing.** Provider mock tests.

---

## NT-004 · Web push notifications

| Field | Value |
|---|---|
| Module | Notifications |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §16.1 (web push, default off, opt-out), §16.2, §16.3 |
| Frontend | AX and DL (service worker not present yet); DL `features/pool/useBoardNotify.ts` ("When push alerts land on the backend this becomes the subscription record") |
| Dependencies | NT-001, NT-006 |

**APIs.**
- `GET /api/v1/notifications/push/public-key` returns `{ "vapidPublicKey": "…" }`.
- `POST /api/v1/notifications/push/subscriptions` with `{ "endpoint": "…", "keys": { "p256dh": "…", "auth": "…" }, "userAgent": "…" }` returns `201`.
- `DELETE /api/v1/notifications/push/subscriptions` with `{ "endpoint": "…" }` returns `204`.

**Business logic.** VAPID web-push. Remove a subscription on a 404 or 410 from the push service. The payload carries only the title, a short body and the deep link (no sensitive content). Respect quiet hours (NT-005) and opt-out.

**Acceptance criteria.** A subscribed browser receives `offer_new` for a doer.

**Testing.** Mock push service.

---

## NT-005 · Chat notification batching, unread-30-minute email and quiet hours

| Field | Value |
|---|---|
| Module | Notifications |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §16.2 (New message: email if unread 30 min), §16.3, §16.5 Batching (10 min) and Timezone (10pm to 8am; quote ready, delivery and payment exempt), FR-NT-007/008 |
| Frontend | None |
| Dependencies | NT-001, CH-004 (read state), FND-010 |

**Business logic.**
1. On each delivered or approved chat message, upsert a per-recipient batch window `(user, project, channel)` that closes 10 min after the first message. When it closes, send one in-app and push notification summarising the count (FR-NT-007).
2. At +30 min, if the recipient has not read the thread (`chat_reads.last_read_at` < the first message time), send one email (client and doer).
3. Quiet hours: for non-exempt events, if the recipient's local time (from `users.timezone`) is between 22:00 and 08:00, defer email, WhatsApp and push to 08:00 local. In-app is written immediately. The exempt keys are `quote_ready`, `quote_updated`, `delivered`, `payment_confirmed` (**Needs Verification**: PRD names "Quote ready, delivery, and payment").

**Acceptance criteria.** 5 messages in 3 minutes produce 1 push. A message read within 30 min produces no email.

**Testing.** Fake-clock job tests.

---

## NT-006 · Notification preferences for clients and doers aligned to the PRD

| Field | Value |
|---|---|
| Module | Notifications |
| Priority | High |
| Status | Partially Implemented (`/users/me/notification-preferences` with UI-specific flags; client-only) |
| PRD reference | §9.5 Notifications (email, WhatsApp and push toggles; in-app cannot be disabled), §16.1, §17.2, FR-NT-002/003, BR-034 |
| Frontend | AX `pages/ProfileSettingsPage.tsx` (`milestoneNotify`, `supervisorMessageNotify`, `escrowInvoiceNotify`, `weeklyDigestNotify`, …), `services/userService.ts`; DL `features/profile/ProfilePage.tsx` (no preferences yet) |
| Dependencies | NT-001 |

**APIs.**
- `GET /api/v1/users/me/notification-preferences` returns `{ "inApp": { "enabled": true, "locked": true }, "email": true, "whatsapp": true, "push": false, "whatsappNumberOnFile": true }`. A doer gets `{ inApp, email, push }` (no WhatsApp column in §16.3).
- `PUT /api/v1/users/me/notification-preferences` with `{ "email": false, "whatsapp": true, "push": true }`. Any `inApp:false` returns 400 `{"message":"In-app notifications cannot be turned off"}`.

**Business logic.** Store on `client_profiles` (`notify_email`, `whatsapp_opt_in`, `notify_push`) and a new `doer_profiles.notify_email`/`notify_push`. Drop `milestone_notify`, `supervisor_message_notify`, `escrow_invoice_notify` and `weekly_digest_notify` (not in the PRD; FND-008 removes the escrow name). Stop upserting a `client_profiles` row for non-clients (today's bug). Defaults: email on, WhatsApp on, push off (§16.1).

**Acceptance criteria.** Opt-outs are respected by the NT-001 dispatcher. In-app cannot be disabled.

**Testing.** E2E per role.

---

# Module: Chat (CH)

## CH-001 · Make AI screening mandatory in production and add a screening evaluation suite

| Field | Value |
|---|---|
| Module | Chat |
| Priority | **Critical** |
| Status | Partially Implemented (logic done in `chat-screening.service.ts`; `CHAT_SCREENING_ENABLED` defaults to false, so messages are delivered unscreened) |
| PRD reference | §13.4, FR-CH-004/005/009/010, BR-015, AC-03, AC-04, AC-05, AC-29, §21.5 (screening unavailable for more than 60 s is Critical), §25.3 (held rate over 5% means over-blocking) |
| Frontend | DL `features/chat/Conversation.tsx`, `ChatPanel.tsx` (expert sees the block reason); AX messages tab (client sees the neutral "being reviewed") |
| Dependencies | OPS-002 |

**Missing work.**
1. Configuration: in `production`, refuse to boot if `CHAT_SCREENING_ENABLED !== 'true'` or `ANTHROPIC_API_KEY` is missing. Default `true` in `.env.example`. The `false` path stays available only in `development` and `test`.
2. Timeout: lower the default `CHAT_SCREENING_TIMEOUT_MS` from 4000 toward the PRD p95 of 800 ms, with a measured p95 histogram metric. Keep fail-closed.
3. Evaluation suite `test/screening/eval.spec.ts` (runs against the real model in a nightly CI job with a key): a fixture set including AC-03 (name, city, university, platform), AC-04 (spelled-out digits, "name at domain dot com", homoglyphs), AC-05 (a phone number on a poster brief must be HELD then approvable, per PRD wording "held, reviewed, and approved"; **Needs Verification**: DEV note §13.4 says legitimate task content should not be flagged, which contradicts AC-05's "is held". Report both rates), and client self-identification to the coordinator (allowed). Pass thresholds: 100% recall on AC-03 and AC-04 cases, and a measured false-positive rate.
4. Metrics: held-rate per day and per role, with an alert when above 5% (over-blocking review).

**Acceptance criteria.** AC-03, AC-04 and AC-29 pass in CI. A production deploy cannot run with screening off.

**Testing.** The eval suite. A boot-config test.

---

## CH-002 · Wire lifecycle system messages

| Field | Value |
|---|---|
| Module | Chat |
| Priority | High |
| Status | Partially Implemented (`ChatService.postSystemMessage()` exists, called nowhere; see `docs/chat-module-plan.md` §6) |
| PRD reference | §13.3, BR-003, §13.3 RULE |
| Frontend | AX `pages/project-detail/tabs/MessagesTab.tsx` (centred system rows) |
| Dependencies | PRJ-001 (outbox) |

**Missing work.** An outbox consumer that maps `project_events` to `postSystemMessage(projectId, eventKey)`:

| Event | Message |
|---|---|
| SUBMITTED | Task submitted |
| QUOTE_SET (v1) | A quote has been sent |
| QUOTE_UPDATED | Your quote has been updated |
| PAYMENT_CAPTURED | Payment confirmed |
| OFFER_ACCEPTED (first) | A [discipline] expert has been allotted to your project |
| OFFER_ACCEPTED (additional discipline) | A [discipline] expert has joined your project |
| REVISION_REQUESTED | Revision requested |
| DELIVERED | Your work has been delivered |
| APPROVED | You approved this delivery. Project complete. |
| FLAGGED | This project has been escalated |
| CANCELLED | This task was cancelled |

`[discipline]` is lowercase from the expert label (for example "A design expert"; **Needs Verification** on the casing). Never post on supervisor assignment or doer reassignment. The system message is posted after commit and is idempotent on the event id.

**Acceptance criteria.** Each lifecycle event produces exactly one centred system message. None mentions doers, payout or sourcing.

**Testing.** A table-driven test.

---

## CH-003 · Moderation SLA alerting and held-queue metrics

| Field | Value |
|---|---|
| Module | Chat |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §6.3 step 4 (15 min), FR-CH-011, §21.5 (held queue older than 30 minutes is High) |
| Frontend | None |
| Dependencies | FND-010, OPS-002 |

**Missing work.** A 5-minute job: count HELD messages older than 15 min and notify the project supervisor (in-app plus push). Older than 30 min sends a High alert to QQD plus OPS. Add `GET /api/v1/portal/messages/held/stats` (staff) returning `{ count, oldestAgeSeconds, byReason }`.

**Acceptance criteria.** A held message aging past 30 min raises the alert.

**Testing.** Fake-clock job test.

---

## CH-004 · Conversation inbox and unread state (both surfaces)

| Field | Value |
|---|---|
| Module | Chat |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §9.2 (unread indicator), §16.2 (unread 30 min), §3.2 (read receipts out of scope: this is the reader's own read state, not receipts) |
| Frontend | AX `pages/CentralMessagesPage.tsx` (all project threads), `components/project/ProjectCard.tsx` (unread dot); DL `features/messages/MessagesPage.tsx`, `features/messages/queries.ts` (`useInbox`, `useUnreadChats`), `features/chat/api.ts` (`fetchInbox`, `fetchThreadId`), `stores/useChatReadStore` |
| Dependencies | Existing chat module |

**APIs.**
1. `GET /api/v1/chat/inbox` (CLIENT, DOER, staff) returns one row per readable channel:
```json
[ { "projectId": "p_9a…", "channel": "client", "title": "Landing page for my bakery", "projectLabel": "AX-000123", "status": "in_progress", "last": { "id": "m_9", "senderLabel": "Coordinator", "preview": "Draft is ready for…", "createdAt": "…" }, "unreadCount": 2 } ]
```
For a doer the channel is `internal`, the title is "Design · Brand identity" (DL `taskTitle`), and there are no client details. `preview` is truncated to 120 chars and follows the same audience serialisation (held messages excluded for recipients).
2. `POST /api/v1/projects/:id/chat/read` with `{ "channel": "client", "lastReadMessageId": "m_9" }` returns `204`.

**Database changes.** `chat_reads(user_id, project_id, channel, last_read_message_id, last_read_at)` pk `(user_id, project_id, channel)`. These are not exposed to other participants (no read receipts, PRD §3.2).

**Acceptance criteria.** Unread counts are accurate. No participant sees another's read state.

**Testing.** E2E.

---

## CH-005 · Socket.IO horizontal scaling (Redis adapter)

| Field | Value |
|---|---|
| Module | Chat / Real-time |
| Priority | Low |
| Status | Not Started |
| PRD reference | NFR-050, NFR-004 |
| Frontend | None |
| Dependencies | Redis (shared with FND-007 and FND-010) |

**Missing work.** `@socket.io/redis-adapter` in `src/common/adapters/socket-io.adapter.ts`. Move the chat rate-limit counter to Redis. Sticky sessions are documented for the polling fallback.

**Acceptance criteria.** With two API instances, a message sent on instance A reaches a client on instance B.

**Testing.** Integration test with two app instances.

---

# Module: Client Account (ACC)

## ACC-001 · Client profile settings aligned to the PRD

| Field | Value |
|---|---|
| Module | Account |
| Priority | Medium |
| Status | Partially Implemented (`/users/me`, `/users/me/personal-info`, `/users/me/company`) |
| PRD reference | §9.5 Profile (name; email read-only; WhatsApp; segment; business name; DOB read-only), §14.2 (currency changeable before the first quote), §14.4 (GSTIN), §17.2 |
| Frontend | AX `pages/ProfileSettingsPage.tsx`, `services/userService.ts` (`getProfile`, `updatePersonalInfo`, `getCompany`, `updateCompany`, `updateAvatar`) |
| Dependencies | FND-008, AUTH-002 |

**API.** `GET /api/v1/users/me` (CLIENT view) returns:
```json
{ "id": "u_1", "fullName": "Jane Doe", "email": "jane@acme.com", "emailEditable": false, "dateOfBirth": "1990-06-14", "dobEditable": false, "whatsappE164": "+447700900123", "phoneE164": "+447700900123", "segment": "BUSINESS", "businessName": "Acme Bakery Ltd", "gstin": null, "currency": "GBP", "currencyEditable": true, "timezone": "Europe/London", "referralCode": "AX-9K2LQ1" }
```
`PATCH /api/v1/users/me` with `{ fullName, whatsappE164, phoneE164, segment, businessName, gstin, currency, timezone }`.

**Business logic.** Changing WhatsApp or phone requires the cross-surface uniqueness check (a clear 409, not a generic P2002). **Needs Verification:** whether a phone change needs OTP verification (no SMS provider in the PRD). `currency` is editable only while the client has no project that has ever been quoted (§14.2). Otherwise 422 `{"code":"CURRENCY_LOCKED"}`. Validate GSTIN with the regex. `designation`, `department` and `avatarUrl` are not in the PRD: keep them read-compatible for the current AX UI, but they are **Needs Product Decision**.

**Acceptance criteria.** Email and DOB cannot change. Currency is locked after the first quote.

**Testing.** E2E.

---

## ACC-002 · Client account deletion

| Field | Value |
|---|---|
| Module | Account |
| Priority | High |
| Status | Not Started |
| PRD reference | §9.5 Danger zone and Deletion rule, §22.2 (retention: account plus 30 days; payment records 8 years anonymised), DPDPA rights §22.3 |
| Frontend | AX `pages/ProfileSettingsPage.tsx` (no danger zone yet) |
| Dependencies | FND-010, AUTH-004 |

**API.** `POST /api/v1/users/me/delete` (CLIENT) with `{ "confirmation": "DELETE" }` returns `202 { "scheduledHardDeleteAt": "2027-01-01T00:00:00Z" }`.
Errors: 400 when the confirmation is not exactly `DELETE`; 422 `{"code":"ACTIVE_PROJECTS","projects":["AX-000123"]}` when any project is in `awaiting_quote, awaiting_payment, in_progress, in_review, delivered`.

**Business logic.** Soft delete (`deleted_at`, status stays ACTIVE but login is blocked), revoke all sessions (logout-all), and cancel any drafts. The `hard-delete-accounts` job at +30 days anonymises personal data (name to "Deleted user", email to `deleted+{id}@invalid`, phone, DOB and WhatsApp to null, client profile PII to null), deletes briefs and attachments whose retention has passed (§22.2: 3 years from completion; **Needs Verification** on how retention interacts with deletion requests), and keeps the financial records (invoices, transactions) with identifiers removed. Free the email and phone for re-registration after the hard delete. Audit `ACCOUNT_DELETED`.

**Acceptance criteria.** Deletion is blocked with active projects. The user cannot log in after a soft delete. Data is anonymised after 30 days.

**Testing.** E2E plus job test.

---

# Module: AdminX (AX)

> All `/api/v1/admin/*` endpoints require ADMIN or FOUNDER unless noted, and are IP-restricted where configured (FND-009). No frontend exists. Response shapes are proposals from the PRD.

## AX-001 · Operational overview

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | High |
| Status | Not Started |
| PRD reference | §12.1 Overview, §18.6 `GET /api/admin/overview`, FR-AX-008 |
| Dependencies | PRT-001, OPS-001 |

**API.** `GET /api/v1/admin/overview` returns:
```json
{ "projectsByStatus": { "awaiting_quote": 4, "awaiting_payment": 9, "in_progress": 22, "in_review": 3, "delivered": 7, "completed": 140, "cancelled": 12 },
  "queues": [ { "queue": "quote", "count": 4, "breached": 1, "oldestAgeMinutes": 52 } ],
  "slaBreaches": [ { "projectCode": "AX-000188", "queue": "quote", "breachedAt": "…", "escalatedTo": "qqd_lead" } ],
  "revenue": { "todayInrMinor": 9200000, "monthInrMinor": 312000000 },
  "alerts": [ { "severity": "high", "type": "held_queue_age", "since": "…" } ] }
```
Revenue is the sum of captured INR equivalents.

**Acceptance criteria.** Numbers match fixtures. The SLA breaches list matches OPS-001.

**Testing.** Aggregation tests.

---

## AX-002 · Profit and loss with breakdowns

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | Medium (P1) |
| Status | Not Started |
| PRD reference | §12.2 (all lines, breakdowns, NOTE), §18.6 `GET /api/admin/pnl`, FR-AX-002, §4.2 (View P&L: QQD partial, Admin yes) |
| Dependencies | PAY-002, PO-001, RF-001, RF-003, CR-001, PO-003 |

**APIs.**
- `GET /api/v1/admin/pnl?from=2026-11-01&to=2026-11-30&groupBy=category|supervisor|currency|urgency|doerLevel|acquisitionSource`
```json
{ "period": { "from": "…", "to": "…" },
  "totals": { "grossRevenue": 312000000, "refunds": 4200000, "netRevenue": 307800000, "doerCost": 128000000, "paymentProcessing": 6100000, "chargebacks": 0, "creditsRedeemed": 900000, "grossMargin": 172800000, "salaries": 60000000, "otherOpex": 5000000, "netMargin": 107800000 },
  "breakdown": [ { "key": "design", "grossRevenue": …, "doerCost": …, "grossMargin": …, "marginPct": 54.2, "projects": 31 } ] }
```
All values are INR minor units.
- `PUT /api/v1/admin/pnl/manual-entries` with `{ "period": "2026-11", "salariesInrMinor": 60000000, "otherOpexInrMinor": 5000000 }` (manual until payroll is integrated).

**Business logic.** Lines per PRD §12.2 sources: gross revenue = captured INR at the capture rate; doer cost = sum of gross payouts before TDS; processing = Razorpay plus RazorpayX fees from webhooks; credits redeemed = the INR value applied. A breakdown by doer level uses each payout's level at the time of the offer (store `level_at_offer` on `project_doers`). QQD may call `GET /api/v1/admin/pnl/projects` (per-project margin only), but the company P&L returns 403 for QQD ("Partial").

**Acceptance criteria.** Totals reconcile with `transactions`.

**Testing.** Fixture P&L test.

---

## AX-003 · Project ledger (full lifecycle and money trail)

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | High (P0) |
| Status | Not Started |
| PRD reference | §12.1 Projects, §18.6 `GET /api/admin/ledger`, FR-AX-001, AC-01 ("AdminX shows a consistent record with correct margin at every step") |
| Dependencies | PRJ-001, PAY-002, PO-001, RF-001 |

**APIs.**
- `GET /api/v1/admin/ledger?q=&status=&category=&from=&to=&page=` returns project rows with `quote`, `paid`, `refunded`, `doerCost`, `margin` and `status`.
- `GET /api/v1/admin/ledger/:projectId` returns `{ project (staff view), events: [project_events], quotes: [quotes_history], transactions: [...], payouts: [...], refunds: [...], reserve: {...}, invoices: [...], audit: [...] }`.
- QQD gets read access to `/api/v1/portal/ledger` with the same data (PRD §11.1 "Ledger: money in, money out, margin per project").

**Acceptance criteria.** The golden-path project shows the correct margin after each step (AC-01).

**Testing.** E2E against the golden-path fixture.

---

## AX-004 · Role appointment and revocation (founder only for QQD and Admin)

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | **Critical** (P0) |
| Status | Not Started (Conflict: self-registration today, fixed by FND-001) |
| PRD reference | §4.1 RULE, §12.1 Roles, §18.6 `POST /api/admin/roles`, FR-AX-003, AC-32 |
| Dependencies | FND-001, FND-005, AUTH-002 (portal surface) |

**API.** `POST /api/v1/admin/roles` with `{ "action": "appoint" | "revoke", "email": "ops@assignexperts.in", "fullName": "…", "phoneE164": "…", "role": "QQD" | "ADMIN" | "SUPERVISOR" | "SUPPORT", "reason": "…" }`.
Authorisation: **QQD and ADMIN appoint or revoke: FOUNDER only** (FR-AX-003; the §4.2 matrix also shows Admin "Appoint QQD: Yes", which conflicts with FR-AX-003 and §12.1 "Founder only". This design follows FR-AX-003 and §12.1; **Needs Verification**). SUPERVISOR and SUPPORT: ADMIN, FOUNDER here or QQD through PRT-015.
Success `200`: `{ "userId": "u_q1", "role": "QQD", "status": "active" }`.
Errors: 403; 409 when the email belongs to a client or doer (cross-surface; an existing client cannot be promoted, so a new staff email is required); 422 when revoking the last FOUNDER.

**Business logic.** Appoint creates a user with the portal surface (OTP sign-in) or, for an existing staff user, changes the role. Revoke sets the role to a disabled staff state (status SUSPENDED plus all sessions revoked); never delete. For a supervisor with active projects, revocation returns 422 `{"code":"HAS_ACTIVE_PROJECTS"}` until reassigned. Audit `ROLE_APPOINTED` / `ROLE_REVOKED` with before and after.

**Acceptance criteria.** Only the founder can create a QQD. Every change is in the audit log.

**Testing.** Role matrix E2E.

---

## AX-005 · Bans, removals and blacklist

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | High |
| Status | Not Started |
| PRD reference | §10.4 (Suspended and Removed states), §10.10 Consequences, §12.1 Bans, §12.3, §18.6 `POST /api/admin/ban`, FR-AX-006, BR-037, §4.2 (Ban a user: Admin only) |
| Dependencies | PO-001, PO-004, PRT-004, PRT-014, RF-001 |

**APIs.**
- `POST /api/v1/admin/ban` with `{ "userId": "u_d9", "action": "suspend" | "remove" | "reinstate", "reason": "Shared contact details with a client" }`.
- `GET /api/v1/admin/blacklist`, `POST /api/v1/admin/blacklist` (manual entry `{ panHash?, phone?, bankHash?, reason }`) and `DELETE /api/v1/admin/blacklist/:id` (audited).

**Effects (PRD §12.3).**

| Action | Effect |
|---|---|
| Suspend client | Cannot submit new tasks (SUB-004 returns 403) and existing projects continue. Login is retained. |
| Remove client | Access revoked (sessions killed). Active projects are listed for Support to refund or complete (creates a Support ticket per project). |
| Suspend doer | No new offers (PRT-004 422). Active projects continue. Balance still paid. The doer dashboard is read-only (doer write endpoints return 403 except the existing project lifecycle). |
| Remove doer | Access revoked. PAN hash, phone hash and bank hash go to the blacklist. **Outstanding cleared balance queued for payout** (PO-001, BR-037, FR-AX-006). Active parts are set REMOVED and return to the supervisor's sourcing queue for reassignment. |
| Blacklist match | Signup (AUTH-002) and payout method (DO-006) are blocked. |

Errors: 403 for non-admins; 404; 422 when banning staff through this endpoint (use AX-004 revoke).

**Acceptance criteria.** A removed doer's available balance creates a QUEUED payout. A blacklisted PAN cannot re-verify.

**Testing.** E2E per action.

---

## AX-006 · Business configuration administration

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | High (P0) |
| Status | Not Started |
| PRD reference | §12.1 Configuration, §18.6 `GET,PUT /api/admin/config`, FR-AX-005, §4.2 (Edit rate reference: Admin), §12.4 (config changes audited) |
| Dependencies | FND-006, FND-005 |

**APIs.**
- `GET /api/v1/admin/config` returns all keys with value, version, `updatedBy` and `updatedAt`.
- `GET /api/v1/admin/config/:key/history` returns the versions.
- `PUT /api/v1/admin/config/:key` with `{ "value": {…}, "expectedVersion": 3 }` returns `200 { key, version: 4 }`. 400 on schema failure, 409 on a version conflict.

**Business logic.** Each key validates against its schema (FND-006). Categories and question sets: removing a question key used by active drafts is allowed (it becomes optional for existing drafts, SUB-002 versioning). Audit `CONFIG_CHANGED` with the before and after JSON.

**Acceptance criteria.** Every listed PRD config area is editable without a deploy.

**Testing.** E2E per key with invalid payloads.

---

## AX-007 · Audit log viewer

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | High |
| Status | Not Started |
| PRD reference | §12.1 Audit log, §12.4, §18.6 `GET /api/admin/audit`, FR-AX-004, AC-32 |
| Dependencies | FND-005 |

**API.** `GET /api/v1/admin/audit?actorId=&action=&targetType=&targetId=&from=&to=&cursor=&limit=100` returns `{ items: [ { id, at, actor: { id, name, role }, action, target: { type, id }, before, after, ip } ], nextCursor }`. Read-only: no PUT or DELETE route exists. Export through AX-008.

**Acceptance criteria.** Every AC-32 action is searchable.

**Testing.** E2E filters.

---

## AX-008 · Financial exports (ledger, TDS, GST, reconciliation)

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | Medium (P1) |
| Status | Not Started |
| PRD reference | §12.1 Financial exports, §18.6 `GET /api/admin/exports/:type`, FR-AX-007 |
| Dependencies | PAY-003, PO-001, AX-003 |

**API.** `GET /api/v1/admin/exports/:type?from=&to=&format=csv|xlsx`, where `type` is one of `ledger | tds | gst | reconciliation | payouts | invoices | audit`. Returns `202 { "exportId": "ex_1" }` for large ranges (a job), then `GET /api/v1/admin/exports/jobs/:exportId` returns `{ status, url, expiresAt }`.
- `tds`: per doer per quarter: PAN (decrypted only in the export, audited as `EXPORT_PII`), name, gross, TDS and section (input for the 26Q filing).
- `gst`: invoice-level GSTR-1 style rows (B2B with GSTIN, B2C, exports).
- `reconciliation`: Razorpay settlements against `transactions` matching.

Also `POST /api/v1/admin/tds-certificates` (multipart, ADMIN or QQD) uploads Form 16A per doer and quarter, which surfaces in DO-010. **Needs Verification** of the certificate process.

**Acceptance criteria.** Totals equal AX-002 for the same period.

**Testing.** Export snapshot tests.

---

## AX-009 · People directory (all clients, doers and staff)

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §12.1 People ("every client, doer, and internal user with status, activity, and history") |
| Dependencies | FND-003 |

**API.** `GET /api/v1/admin/people?role=&status=&q=&page=` and `GET /api/v1/admin/people/:userId` return the profile, role profile, project counts, money totals, flags, tickets, bans, login history and audit excerpts. PII access is audited (`PII_VIEWED`).

**Acceptance criteria.** Search by email, phone, doer code or project code.

**Testing.** E2E.

---

## AX-010 · AdminX analytics (funnel, acquisition, conversion, retention)

| Field | Value |
|---|---|
| Module | AdminX |
| Priority | Low |
| Status | Needs Verification |
| PRD reference | §12.1 Analytics, §21 (separate analytics properties per brand, no PII in events) |
| Dependencies | PRJ-001, SUB-004 |

**Description.** The PRD places behavioural analytics in third-party properties (§21) and lists AdminX "Analytics". It does not say whether AdminX embeds the third-party dashboards or computes server-side funnels.

**Proposed minimum (backend-computable without new tracking).** `GET /api/v1/admin/analytics/funnel?from=&to=&brand=assignx` returns counts from server data: drafts created, then submitted, then quoted, then paid, then delivered, then approved, with median times between steps, and by acquisition source and category. `GET /api/v1/admin/analytics/retention?cohort=month` returns repeat-client cohorts. No PII.

**Acceptance criteria.** Confirm the scope with product before building.

**Testing.** Aggregation tests.

---

# Module: Operations (OPS)

## OPS-001 · Stalled-project and queue-SLA monitor

| Field | Value |
|---|---|
| Module | Operations |
| Priority | High |
| Status | Not Started |
| PRD reference | §5.2 (DEV: "the single most valuable operational safeguard"), NFR-056, FR-AX-008, §21.5 |
| Dependencies | FND-010, PRT-001 (queue definitions), NT-001 |

**Business logic.** A job every 15 minutes evaluates every non-terminal project against the §5.2 table:

| Status / condition | Queue | SLA | Escalate to |
|---|---|---|---|
| awaiting_quote | QQD quote | 30 min | QQD lead at 45 min |
| awaiting_payment | none (client) | quote expiry | auto-cancel at +24h (QT-003) |
| in_progress, no supervisor | QQD assignment | 15 min | QQD lead at 30 min |
| in_progress, no accepted doer | supervisor sourcing | 2 h | open pool, then the supervisor executes (alert to supervisor and QQD) |
| in_progress, work underway | supervisor active | project deadline (`paid_at + duration`) | Support on flag |
| in_review | supervisor QC | 4 h | QQD at 8 h |
| delivered | none (client) | 14 days | silent release eligible (PRT-010) plus reminders day 3 and 7 |
| completed, payout not executed | QQD disbursement | 24 h | QQD lead |

It also covers ticket SLAs (SUP-003), flag responses (2 h), held messages (CH-003), progress staleness (48 h) and a project in **no** queue, which raises "stalled" (PRD: "it is stalled and must raise an alert").
Writes `sla_breaches(id, project_id null, ticket_id null, queue, due_at, breached_at, escalated_to, resolved_at)`. Notifies via NT-001 staff alerts. **Needs Verification:** "QQD lead" and "supervisor lead" are not roles in §4.1, so this design notifies all QQD users (configurable list `sla.escalationUserIds`).

**API.** `GET /api/v1/portal/sla-breaches?open=true` (QQD, ADMIN).

**Acceptance criteria.** Each row of the table produces a breach and an alert with a fake clock. Resolution clears it.

**Testing.** Table-driven job tests.

---

## OPS-002 · Operational alerting and service metrics

| Field | Value |
|---|---|
| Module | Operations |
| Priority | High |
| Status | Not Started |
| PRD reference | §21.5 (all alert conditions), NFR-004/005/006/009, NFR-050/052, NFR-054 |
| Dependencies | FND-010, CH-001, FND-003, PAY-002, FND-004 |

**Missing work.** Prometheus metrics (`/metrics`, IP-restricted): HTTP latency histograms by route, error rates, screening latency and failure counters, webhook success and failure, queue depths, scan backlog, held-queue age. An alert routing service (`AlertsService.raise(severity, type, details)`) to an on-call channel (pager or Slack webhook, **Needs Verification**), with the PRD §21.5 rules:

| Condition | Severity |
|---|---|
| Confirmed identity exposure (leak guard hit) | Critical page |
| Screening unavailable for more than 60 s | Critical |
| Payment webhook failure rate above 1% over 15 min | Critical |
| Internal-only field detected in a response | Critical |
| Quote queue SLA breach | High |
| Held queue older than 30 min | High |
| Disbursement queue older than 24 h | High |
| Endpoint error rate above 2% | High |
| Progress stale for 48 h | Medium |
| Scan backlog above 50 | Medium |

Include a backup and restore runbook check (NFR-054: daily backups, 30-day retention, tested restore). This is infrastructure, **Needs Verification** of the hosting target.

**Acceptance criteria.** Each condition can be triggered in staging and reaches the channel.

**Testing.** Alert rule unit tests.

---

## OPS-003 · Data retention and deletion jobs

| Field | Value |
|---|---|
| Module | Operations / Compliance |
| Priority | Medium |
| Status | Not Started |
| PRD reference | §22.2 retention table, FR-SU-012, BR-024, §10.4 RULE |
| Dependencies | FND-010, FND-004 |

**Jobs (daily).**

| Data | Rule (PRD §22.2) | Action |
|---|---|---|
| Drafts plus files | 30 days after last change | delete (SUB-002) |
| Identity documents | ≤30 days after verification | delete files (PRT-014) |
| Project briefs, attachments, deliverables, chat | 3 years from completion | delete files and redact message bodies, keep metadata |
| IP and device data (`login_events`, `otps.ip`, sessions) | 12 months | null out |
| Account details after deletion | account life plus 30 days | anonymise (ACC-002) |
| Payment records, invoices, TDS | 8 years | retain, anonymised after account deletion |
| Audit log, PAN hash | indefinite | retain |

All deletions are logged (counts per run) to the audit log as `RETENTION_RUN`.

**Acceptance criteria.** Fixtures older than each threshold are purged and newer ones are kept.

**Testing.** Fake-clock job tests per row.
