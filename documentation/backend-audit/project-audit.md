# AssignX Backend Audit: Project Audit

**Audit date:** 2026-12-01
**Scope:** PRD v1.0 (AssignExperts-Platform-PRD-v1.docx), backend `D:\assignX`, frontends `D:\asignX frontend apps\assign-X` and `D:\asignX frontend apps\Dolancer`.
**Method:** I read the full PRD (§1 to §25). I read every backend controller, service, DTO, guard, the Prisma schema, migrations and the chat plan (`docs/chat-module-plan.md`) down to the business logic, not just the endpoint names. I traced every API call in both frontends to its backend counterpart, or found that none exists.

Related documents in this folder:
- `gap-analysis.md`: requirement-by-requirement status.
- `existing-api-inventory.md`: every live endpoint and its verdict.
- `module-backlog.md`: pending work by module.
- `backend-tickets.md`: implementation-ready tickets.
- `development-summary.md`: counts, dependencies and build order.

---

## 1. What the PRD describes

A managed-work platform with **four surfaces on one backend**:

| Surface | Users | Purpose | Frontend present? |
|---|---|---|---|
| AssignX | Clients | Submit, pay, track, chat, approve | Yes (`assign-X`), but it follows a different product model (see §4.1) |
| Dolancer | Doers | Onboard, verify, receive offers, do work, get paid | Yes (`Dolancer`), but it is built on Supabase, not this backend (see §4.2) |
| Supervisor Portal | QQD, Supervisor, Support | Quote, assign, oversee, QC, deliver, disburse, resolve | **No frontend** |
| AdminX | Founder, Admin | P&L, ledger, roles, bans, configuration, audit | **No frontend** |

Core lifecycle (PRD §5, §6.1): submission, then `awaiting_quote`, then the QQD quote moves it to `awaiting_payment`. A verified Razorpay webhook moves it to `in_progress`. QQD assigns a supervisor, who offers the work to a doer. The doer accepts and the supervisor sets the working link. The doer submits (`in_review`), the supervisor runs QC and delivers (`delivered`), and the client approves (`completed`). QQD then executes the payout with TDS through RazorpayX. `cancelled` is reachable before payment by the client and afterwards through Support and QQD.

Non-negotiable rules enforced server-side (PRD §19, BR-001 to BR-038). The ones driving most of the backend work:
- **Two-way anonymity:** the client never learns who the doer is, and the doer never learns who the client is (BR-001/002/003/004, serialiser-level exclusion plus an automated test).
- **Money integrity:** payment in full before work, status advances only on a signature-verified webhook, integer minor units, gapless GST invoice numbers, cumulative-FY TDS, immutable disbursement log (BR-005/006/025/029/030/031).
- **Role separation:** only QQD sets quotes or moves money, Support investigates but cannot refund, and only the founder appoints QQD and Admin (BR-008/010, FR-AX-003).
- **Gates:** 3 free revisions, 3 flags, a 3-project doer cap, a working link required before start, QC and a deliverable required before delivery, verification required before offers, and training never a gate (BR-012/013/021/022/023, FR-SV-007/010).

## 2. Backend as built

### 2.1 Architecture

| Area | Finding |
|---|---|
| Framework | NestJS 11, Express, Prisma 6, PostgreSQL. Swagger is optional. Helmet and CORS are on. Global `ValidationPipe` (whitelist, forbidNonWhitelisted). Global exception filter that hides internals and maps Prisma codes. |
| Modules | `health`, `auth`, `users`, `notifications`, `tickets`, `work`, `chat` (`src/app.module.ts`). |
| Auth | JWT bearer (1 day) plus opaque refresh tokens (30 days). `JwtAuthGuard` re-reads the user and blocks SUSPENDED/REMOVED. `RolesGuard` with FOUNDER as superuser. Guards are applied per controller; there is no global guard. |
| Real-time | Socket.IO `/chat` namespace with JWT handshake (`src/modules/chat/chat.gateway.ts`). In-memory adapter only. |
| Storage | Two mechanisms. Legacy `uploads/` is **publicly served** (`main.ts` `useStaticAssets`). Chat uses private `storage/` with access-checked streaming. |
| AI | `@anthropic-ai/sdk` for chat screening (Claude Haiku), fail-closed, **disabled by default**. |
| Jobs / scheduler | None. No `@nestjs/schedule`, queue or cron. Every SLA, expiry, reminder and retention rule in the PRD depends on this. |
| External integrations | None. No Razorpay, RazorpayX, Resend, WhatsApp, web push, virus scanner or workspace provider. |
| Tests | Unit specs for auth, guards, work, users, notifications, tickets, chat (serializer, access, screening), health and the exception filter. No permission-matrix suite, no leak test, no e2e beyond the template. |

### 2.2 Data model (`prisma/schema.prisma`)

| Model | PRD alignment |
|---|---|
| `User` | Good base: role discriminator with all 7 roles, unique email and phone (implements BR-026), `dateOfBirth`, `status`, `deletedAt`. Extra fields come from the password/2FA model and the AssignX enterprise UI (`designation`, `department`, `avatarUrl`). |
| `ClientProfile` | Close to PRD §17.2 (segment, gstin, currency, acquisition source, notify flags, credit balance, referral code, `referredBy`). Extra notification flags match the AssignX UI, not the PRD (`escrowInvoiceNotify`, which also uses the banned word). |
| `DoerProfile` | Close to PRD §17.3 (doer code, fields, level, balances, `fyPaidTotalInr`, availability, `panHash`, encrypted payout details). Nothing reads or writes it except registration. |
| `Project` | **Does not match PRD §17.4.** Statuses are `DRAFT, UNDER_REVIEW, IN_PROGRESS, IN_REVIEW, COMPLETED, CANCELLED` (PRD: `awaiting_quote, awaiting_payment, in_progress, in_review, delivered, completed, cancelled`). Category is a hard-coded enum of 9 values that differ from PRD §3.3 (PRD: slug from config). It carries client budget fields, phases and milestones that the PRD does not have. It has no quote, urgency, `deadline_utc`, `category_answers`, FX, Razorpay, invoice, flag or revision counters, lifecycle timestamps, `qqd_id` or `expected_doer_cost_inr`/`margin_inr`. `currency` defaults to the display string `"INR (₹)"`. `supervisorId` points at a `Supervisor` display table, not a user. |
| `Supervisor` | A public "profile card" table (name, avatar, rating 4.95 default, email, phone, bio) seeded with fabricated people (`prisma/seed.ts`). The PRD has no such entity: supervisors are users with role SUPERVISOR. |
| `ProjectDoer` | Matches PRD §17.5. Only chat reads it; nothing creates rows. |
| `Message` | Matches PRD §17.6 and goes further (PENDING state, idempotency). |
| `ProjectAttachment` | Partly matches PRD §17.7 (kind, `storageKey`, `uploadedByRole`). Missing `scan_status`, `client_visible`, `draft_id`, `mime_type` allowlist and `size_bytes` semantics. |
| `Notification` | UI-shaped (`category`, `title`, `message`, `actionRoute`). PRD §17.8: `event_type`, `channels_sent`, `read_at`. |
| `SupportTicket` | Minimal. No reference, category enum, priority, owner, internal notes, resolution or messages. |
| `AuditLog` | Exists, but it is written only on registration and chat moderation. It is not protected against update or delete. |
| `PaymentMethod` | Client saved cards. Not in the PRD. |
| `ProjectPhase`, `Milestone`, `ProjectActivity` | AssignX-UI-specific. Not in the PRD. |
| **Missing PRD tables** | `drafts`, `quotes_history`, `transactions`, `payouts`, `reserve_entries`, `credits_ledger`, `ratings`, `flags`, `training_modules`, `training_completions`, `config`, `blacklist`, plus supporting tables the PRD implies: invoices and invoice sequence, QC records, snapshots, offers history, workspace identities, verification documents, referrals, notification deliveries, push subscriptions. |

### 2.3 What is genuinely done

1. **Chat and moderation (PRD §13):** about 85% complete and of good quality. Two channels per project, the policy layer (`chat-access.service.ts`), audience serialisers with tests, held-message semantics, fail-closed LLM screening, moderation queue and decisions with audit, rate limiting, idempotent send, private attachments and the Socket.IO transport. The remaining gaps are screening disabled by default, unwired system messages, no virus scan and no SLA alerting.
2. **Cross-surface identity uniqueness and the age gate:** the DB unique constraints and `AuthService.checkCrossSurfaceUniqueness` / `validateAge` are correct in isolation, but they can be bypassed by `/work/requests/quick`, `/auth/social` and optional DOB.
3. **OTP verification mechanics:** hashed code, 10-minute expiry, 5-attempt lock and consume-once.
4. **Notification read state:** list, mark read and mark all read.

Everything else is either missing or shaped around the AssignX demo UI rather than the PRD.

## 3. Critical findings (fix before any further feature work)

| # | Finding | Evidence | Ticket |
|---|---|---|---|
| 1 | **Anyone can register as FOUNDER/ADMIN/QQD.** `RegisterDto.role` accepts any role and `AuthService.register` trusts it. | `src/modules/auth/dto/register.dto.ts`, `auth.service.ts:40` | FND-001 |
| 2 | **Social login account takeover.** `/auth/social` never verifies `idToken`; it logs in whatever `email` is posted. | `auth.service.ts:203-249` | AUTH-006 |
| 3 | **2FA bypass.** `/auth/2fa/validate` needs only email plus TOTP. The `tempToken` is never stored or checked. The TOTP secret is also sent to a third-party QR service. | `auth.service.ts:179-188, 415-434, 473-514` | AUTH-005 |
| 4 | **Uploaded briefs are public.** `uploads/` is served statically with no auth. | `src/main.ts` `useStaticAssets`, `work.service.ts:843-871` | FND-004 |
| 5 | **Anonymity broken on the client surface.** Named supervisors with email and phone are returned by `/work/categories` and `/work/requests/:id`. Fake ratings are published. | `work.service.ts:127-231, 648-692` | SUB-001, DM-002, PRJ-003 |
| 6 | **Fabricated data in production responses.** Demo notifications and tickets are inserted on first read. `/users/me` returns a fake account manager and "escrow" wording. | `notifications.service.ts`, `tickets.service.ts`, `users.service.ts:20-44` | FND-008 |
| 7 | **Guest quick-create skips every signup rule** (OTP, 18+, phone cross-surface check). | `work.service.ts:556-643` | SUB-004, SUB-005 |
| 8 | **OTP is never delivered.** Passwordless auth cannot work outside development. | `auth.service.ts:269-270` | AUTH-001 |
| 9 | **Refresh tokens stored in plaintext; tokens in JSON and localStorage** (NFR-011). | `auth.service.ts:687-697`, `assign-X/src/services/apiClient.ts` | AUTH-003 |
| 10 | **Hard-coded JWT secret fallback** `'super-secret-assignx-jwt-key-2026'` in four places. | `auth.module.ts`, `jwt-auth.guard.ts`, `auth.service.ts`, `work.controller.ts` | FND-009 |

## 4. Frontend analysis

### 4.1 AssignX client app (`assign-X`)

- **Stack:** React 19 + Vite. Custom fetch client (`src/services/apiClient.ts`) with bearer tokens in `localStorage` and refresh-on-401.
- **Wired to the backend:** login, register, social, 2FA, forgot password, profile and settings (personal, company, password, sessions, payment methods, notification preferences), notifications, tickets, work templates, attachment upload, create work request, quick create (landing modal), get work request (submitted page).
- **Mock-only (no backend calls):** dashboard project list, My Work, project detail (overview, progress, milestones, deliverables, messages, files, payments, activity tabs), central messages, central payments, calendar. All read `src/data/mockData.ts` through `src/context/AppContext.tsx`. Approve milestone, request changes, pay milestone and send message mutate local state only.
- **Product-model divergence from the PRD:**
  - Client sets a **budget** (fixed, range or estimate) and the project is paid in **milestones**. PRD: no client budget, one fixed QQD quote, paid in full up front (§2.1, §8, §14).
  - Client sees a **named supervisor** with avatar, rating, email and phone. PRD: client sees "Coordinator" only (§4.3, BR-003).
  - **Password plus Google/GitHub plus 2FA** login. PRD: passwordless email OTP (§3.1, §18.1).
  - 6-step create flow (objective, category, specifications, financial allocation, delivery, summary) instead of the PRD flow (hero, category, config-driven question set, urgency and timeline, review with terms, account details, OTP, confirmation) (§8).
  - Categories differ from PRD §3.3.
  - "Escrow" wording in UI and services (`userService.setDefaultPaymentMethod` doc, `escrowProtection`).
- **Consequence:** the AssignX frontend needs substantial rework to match the PRD. Backend tickets follow the PRD and record the frontend files affected so the frontend team can plan.

### 4.2 Dolancer doer app (`Dolancer`)

- **Stack:** React 19 + Vite, TanStack Query, Zustand, Supabase JS. It has a demo mode with in-browser sample data.
- **Backend dependency:** the app talks only to a **Supabase project** from another `assign-x` monorepo (views `doer_pool`, `projects_doer`, `ledger_doer`, `payout_methods_doer`, `payouts_doer`; RPCs `claim_project_as_doer`, `start_work`, `submit_for_review`, `set_working_doc`, `set_project_progress`, `doer_earnings_summary`, `my_rating_summary`, `grade_lesson`, `ensure_invite_code`, `submit_kyc`, `my_country`, `set_my_country`, `set_primary_payout_method`; edge functions `set-payout-method`, `check-payout-account`, `send-payout-code`). **None exists in this NestJS backend**, and this backend has no doer endpoints at all.
- **Its own documentation already lists backend gaps** (`Dolancer/docs/BACKEND-HANDOFF.md`): no concurrency cap, no pending balance, a level ladder that mismatches the PRD, training gating that inverts FR-DO-007, no server-side message screening, and payout APIs that are needed.
- **Divergence from the PRD:**
  - The doer **sets the working link** themselves (`features/work/api.ts` `setWorkingDoc`). PRD: the supervisor creates it in a company workspace (BR-018, FR-SV-007).
  - Training completion **gates claiming**. PRD forbids this (FR-DO-007, BR-022).
  - A **doer application with bio** that needs approval (`ProfilePage.tsx`). PRD: light onboarding, no application wall (FR-DO-001).
  - Verification collects a PAN document plus a **selfie**. PRD: PAN plus government photo ID plus payout details (FR-DO-004).
  - Referral page advertises a "5% bonus". PRD: ₹100 to ₹200 cash, configurable (§10.9).
  - Levels L1/L2 at a 4.7 average. PRD: L1/L2/L3 by project count and a 4.0 average (§10.6).
  - The "pool" is a list of assigned offers the doer accepts. This maps to PRD offers. A true open pool is only a fallback (§6.4).
- **Frontend requirements that do not conflict with the PRD and are adopted into tickets:** payout method verification (account-name check, OTP to change, 24h activation hold, one method per type, primary flag), payout statuses (`sending`, `paid`, `failed`, `rerouted`) with UTR, ticket message threads, notification `deep_link` and `template_type`, inbox thread list, lesson quizzes with grading, and cursor pagination on offers.

### 4.3 Supervisor Portal and AdminX

No frontend exists. All portal and admin tickets are designed from the PRD (§11, §12, §18.5, §18.6). The response shapes in those tickets are proposals and are marked as such.

## 5. Readiness against PRD build stages (§25.1)

| Stage | Exit criterion | State |
|---|---|---|
| 1. Foundation | Any role signs in and reaches a role-appropriate shell | **Not met.** OTP is not delivered, there is no permission layer or config service, and role self-assignment is open. |
| 2. Submission | Visitor submits and it appears in the QQD queue | **Not met.** No drafts, question sets or QQD queue. Legacy flow contradicts the PRD. |
| 3. Money in | Quote paid; status advances only on a verified webhook | **Not met.** No quote or payment code. |
| 4. Communication | All chat acceptance criteria pass | **Mostly met.** Screening must be on by default, plus system messages. |
| 5. Dolancer | Doer registers, verifies, accepts, completes | **Not met.** No doer endpoints. |
| 6. Delivery | Golden path end to end | **Not met.** |
| 7. Money out | Doer paid with correct TDS; ledger reconciles | **Not met.** |
| 8. Support and Admin | Complaint raised, investigated, resolved with money | **Not met.** |
| 9. Notifications | Every matrix row fires with opt-outs | **Not met.** In-app storage only, no dispatch. |
| 10. Hardening | All 36 AC pass | **Not met.** |

## 6. Items marked Needs Verification

| Item | Why it cannot be verified from the sources | Tickets |
|---|---|---|
| Status transition table | PRD FR-PR-003 and §17.4 reference a "transition table" that is not in the document. Transitions in PRJ-001 are derived from §5.1, §6 and §9.3. | PRJ-001 |
| Workspace provider for working links and the in-app viewer | PRD says "company-owned workspace" and "document content" but does not name the product (Google Docs, Notion, other). It determines viewer extraction and anonymous identity provisioning. | PRT-006, PRJ-010 |
| Virus-scanning provider | Not named. | FND-004 |
| FX rate source at quote and capture | PRD says FX is handled by the payment provider. Whether Razorpay returns the rate on capture (or a rate API is required) must be confirmed. | FND-011, PAY-002 |
| TDS statutory threshold value and certificate format (Form 16A) | PRD names section 194J at 10% and "statutory threshold" without a value. Dolancer's handoff also says "TDS stays as it is until the section and rate are confirmed". | PO-001, DO-010 |
| GST rates, SAC code, company GSTIN | Not in the PRD. A CA opinion is a pre-launch obligation (§25.2). | PAY-003 |
| Whether password login, Google/GitHub sign-in and 2FA remain in V1 | PRD specifies passwordless OTP only. Both frontends use other methods. | AUTH-002, AUTH-005, AUTH-006 |
| Saved payment methods for clients | Not in the PRD. | PAY-005 |
| Analytics in AdminX | §12.1 lists "Analytics: funnel, acquisition, conversion, retention". §21 places event tracking in third-party properties, so how AdminX consumes it is unspecified. | AX-010 |
| Doer-facing label for the client | Not in the PRD. The Dolancer docs note this; Dolancer uses "Client". | DO-009 |
