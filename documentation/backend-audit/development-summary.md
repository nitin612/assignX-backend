# Development Summary

**Audit date:** 2026-12-01. **Inputs:** PRD v1.0, backend `D:\assignX`, frontends `assign-X` and `Dolancer`.
Companion files: `project-audit.md`, `gap-analysis.md`, `existing-api-inventory.md`, `module-backlog.md`, `backend-tickets.md`.

---

## 1. Overall progress

| Measure | Value | Basis |
|---|---|---|
| PRD functional requirements (117 with backend scope or FE-only) | **11 done (9%)**, 16 partial (14%), 82 missing (70%), 8 frontend-only | `gap-analysis.md` §1 |
| Business rules (38) | 4 done, 9 partial, 20 missing, 5 copy/frontend-only | `gap-analysis.md` §3 |
| Acceptance criteria (36) | 4 passable today (AC-06, AC-07, AC-08, and AC-29 only when screening is switched on); 32 blocked | `gap-analysis.md` §1 |
| PRD §18 endpoints (about 70) | 4 exist in PRD form (chat history and send, internal channel, moderate); 1 partial (`request-code`/`verify-code`); the rest are missing | `existing-api-inventory.md` §8 |
| Build stages (§25.1) | Stage 4 (communication) mostly met; stages 1 to 3 and 5 to 10 not met | `project-audit.md` §5 |
| Dolancer frontend backed by this API | **0%** (all calls go to Supabase) | `existing-api-inventory.md` §9 |
| AssignX frontend backed by this API | Auth, settings, notifications, tickets and the legacy create flow only. Projects, payments, messages and deliverables are mock data. | `project-audit.md` §4.1 |

**By module (estimate from requirement coverage):** Chat about 85%. Auth about 35% (mechanics exist; delivery, surfaces and security are missing). Notifications about 10%. Users/settings about 30% (shaped for a different UI). Everything else (submission, quoting, payments, portal, Dolancer, payouts, refunds, credits, AdminX, ops) about 0 to 5%.

---

## 2. Ticket counts

**Total: 113 tickets.**

| Priority | Count |
|---|---|
| Critical | 49 |
| High | 40 |
| Medium | 21 |
| Low | 3 |

| Status | Count |
|---|---|
| Not Started | 76 |
| Partially Implemented | 30 |
| Needs Verification | 5 |
| Needs Product Decision | 2 |

| Module | Tickets | Module | Tickets |
|---|---|---|---|
| Supervisor Portal (PRT) | 17 | Payments (PAY) | 5 |
| Dolancer (DO) | 13 | Chat (CH) | 5 |
| Foundation (FND) | 12 | Payouts (PO) | 4 |
| Client Projects (PRJ) | 12 | Quoting (QT) | 3 |
| AdminX (AX) | 10 | Refunds (RF) | 3 |
| Auth (AUTH) | 6 | Support (SUP) | 3 |
| Notifications (NT) | 6 | Operations (OPS) | 3 |
| Submission (SUB) | 5 | Data Model (DM), Credits (CR), Account (ACC) | 2 each |

---

## 3. Fix immediately (security, before any feature work)

These are exploitable in the current code. Most are small.

| Ticket | Defect | Minimal fix |
|---|---|---|
| FND-001 | Anyone can self-register as FOUNDER, ADMIN or QQD | Drop `role` from `RegisterDto` and force CLIENT |
| AUTH-006 | `/auth/social` issues a session for any posted email (no token verification) | Return 404 from the endpoint until real OAuth is built |
| AUTH-005 | `/auth/2fa/validate` bypasses the password step; the TOTP secret is sent to a third-party QR service | Require a server-stored challenge; render the QR locally |
| FND-004 (containment step) | Client briefs under `/uploads` are publicly readable | Remove `useStaticAssets('uploads')` and serve through an authenticated route until full private storage lands |
| SUB-005 (step 1) | `/work/requests/quick` creates accounts with no OTP, no age gate and no phone check | Return 410 outside development |
| FND-009 | Hard-coded JWT secret fallback in 5 places | Remove fallbacks and validate env at boot |
| FND-008 | Fabricated notifications, tickets, account manager and "escrow" text returned to users | Delete seeding and fake fields |

---

## 4. Key dependencies

```mermaid
graph TD
  FND001[FND-001 role fix] --> FND002[FND-002 policy layer]
  DM001[DM-001 project model] --> PRJ001[PRJ-001 state machine]
  DM002[DM-002 supervisors as users] --> FND002
  DM001 --> FND003[FND-003 serialisers + leak test]
  FND006[FND-006 config] --> SUB001[SUB-001 categories/question sets]
  AUTH001[AUTH-001 OTP delivery] --> AUTH002[AUTH-002 surface signup]
  NT002[NT-002 Resend] --> AUTH001
  SUB001 --> SUB002[SUB-002 drafts] --> SUB003[SUB-003 uploads] --> SUB004[SUB-004 submit]
  AUTH002 --> SUB004
  FND004[FND-004 private storage + scan] --> SUB003
  PRJ001 --> SUB004
  SUB004 --> QT001[QT-001 quote]
  QT001 --> PAY001[PAY-001 order] --> PAY002[PAY-002 webhook] --> PAY003[PAY-003 invoice]
  PAY002 --> PRT002[PRT-002 assign supervisor]
  PRT002 --> PRT004[PRT-004 offers]
  PRT005[PRT-005 brief redaction] --> PRT004
  DO005[DO-005 verification] --> PRT014[PRT-014 verify doer] --> PRT004
  PRT004 --> DO007[DO-007 accept/decline]
  DO007 --> PRT006[PRT-006 working link] --> DO009[DO-009 start/submit]
  DO009 --> PRT008[PRT-008 QC] --> PRT009[PRT-009 deliver] --> PRJ005[PRJ-005 approve]
  PRJ005 --> PO001[PO-001 payout + TDS] --> PO002[PO-002 RazorpayX webhook]
  DO006[DO-006 payout methods] --> PO001
  FND010[FND-010 jobs] --> QT003[QT-003 expiry jobs]
  FND010 --> OPS001[OPS-001 SLA monitor]
  PRJ001 --> NT001[NT-001 notification engine]
```

**Critical path to the golden path (AC-01):**
FND-001, then DM-001/DM-002, then FND-002/FND-003, then AUTH-001/AUTH-002, then FND-006, then SUB-001 to SUB-004 (with FND-004 and PRJ-001), then QT-001, then PAY-001/PAY-002/PAY-003, then PRT-002, then DO-001/DO-005/DO-006 with PRT-014, then PRT-005/PRT-004, then DO-007, then PRT-006, then DO-009, then PRT-008/PRT-009, then PRJ-005, then PO-001/PO-002.

---

## 5. Recommended development order

Phases follow the PRD build sequence (§25.1). Every ticket appears in exactly one phase. Exit criteria are the PRD's own.

### Phase 0: Security containment (immediate)
FND-001, FND-008, FND-009, AUTH-005, AUTH-006, SUB-005 (step 1 now; endpoint removal after the AssignX frontend migrates). Also the FND-004 containment step from §3.
**Exit:** none of the §3 defects reproducible.

### Phase 1: Foundation (PRD stage 1)
DM-001, DM-002, FND-002, FND-003, FND-004, FND-005, FND-006, FND-007, FND-010, FND-011, FND-012, AUTH-001, AUTH-002, AUTH-003, AUTH-004, PRJ-001, NT-002.
**Exit (PRD):** a user of any role can sign in and reach a role-appropriate shell.

### Phase 2: Submission (PRD stage 2)
SUB-001, SUB-002, SUB-003, SUB-004, PRJ-002, PRJ-003, PRJ-004, PRT-001, NT-001, CH-002.
**Exit:** a visitor submits a task, and it appears in the QQD quote queue.

### Phase 3: Money in (PRD stage 3)
QT-001, QT-002, QT-003, PAY-001, PAY-002, PAY-003, PAY-004, PRJ-012, PRT-002, CR-001.
**Exit:** a quote is paid and status advances only on a verified webhook (AC-09, AC-10, AC-25, AC-26, AC-27).

### Phase 4: Communication (PRD stage 4)
CH-001, CH-003, CH-004, CH-005, PRJ-011.
**Exit:** all chat acceptance criteria pass (AC-03 to AC-08, AC-29).

### Phase 5: Dolancer (PRD stage 5)
DO-001, DO-002, DO-003, DO-004, DO-005, DO-006, DO-007, DO-009, DO-013, PRT-003, PRT-004, PRT-005, PRT-006, PRT-013, PRT-014, PRT-015, PRT-016.
**Exit:** a doer can register, verify, accept and complete work (AC-18, AC-19, AC-20).

### Phase 6: Delivery (PRD stage 6)
PRT-007, PRT-008, PRT-009, PRT-010, PRT-011, PRJ-005, PRJ-006, PRJ-008, PRJ-009, PRJ-010, DO-011.
**Exit:** the golden path completes end to end (AC-01, AC-15, AC-21, AC-28).

### Phase 7: Money out (PRD stage 7)
PO-001, PO-002, PO-003, PO-004, RF-001, RF-002, RF-003, DO-010, DO-012, CR-002.
**Exit:** a doer is paid with accurate TDS and the ledger reconciles (AC-16, AC-17, AC-23, AC-24).

### Phase 8: Support and Admin (PRD stage 8)
SUP-001, SUP-002, SUP-003, PRJ-007, PRT-012, PRT-017, DO-008, ACC-001, ACC-002, AX-001, AX-002, AX-003, AX-004, AX-005, AX-006, AX-007, AX-008, AX-009, OPS-001.
**Exit:** a complaint can be raised, investigated and resolved with money moved correctly (AC-22, AC-32).

### Phase 9: Notifications (PRD stage 9)
NT-003, NT-004, NT-005, NT-006.
**Exit:** every matrix row fires correctly with opt-outs honoured.

### Phase 10: Hardening (PRD stage 10)
OPS-002, OPS-003, AX-010, PAY-005. Plus the full acceptance pass: the permission matrix (AC-31, from FND-002), the leak test (AC-02, from FND-003), a security review and load tests (NFR-001 to 009).
**Exit:** all 36 acceptance criteria pass.

**Parallelisation.** After Phase 1, three streams can run largely in parallel with separate owners: (A) client and money-in (Phases 2 and 3), (B) Dolancer and portal sourcing (Phase 5 tickets that do not depend on payment: DO-001 to DO-006, DO-013, PRT-014 to PRT-016), and (C) chat completion (Phase 4). They converge at Phase 6.

---

## 6. Decisions needed before or during build

| # | Decision | Tickets blocked or affected | Owner |
|---|---|---|---|
| D-1 | Keep password login, Google/GitHub sign-in and/or TOTP 2FA in V1? (PRD: passwordless OTP only) | AUTH-002, AUTH-005, AUTH-006 | Product |
| D-2 | Rework the AssignX frontend to the PRD model (quote, single payment, Coordinator label, config question sets)? The backend follows the PRD either way. | SUB-005, PRJ-*, PAY-* (frontend side) | Product, Frontend |
| D-3 | Re-point the Dolancer data layer from Supabase to this API (the Supabase project stops being the source of truth) | All DO-* | Product, Frontend |
| D-4 | Client saved payment methods: remove, or move to Razorpay tokenisation | PAY-005 | Product |
| D-5 | Explicit status transition table (PRD references one that is missing) | PRJ-001 | Product |
| D-6 | Workspace provider for working links and the viewer (Google Docs or another) | PRT-006, PRJ-010 | Product, Ops |
| D-7 | TDS threshold, certificate process; GST rates, SAC code, export zero-rating wording | PO-001, DO-010, PAY-003, AX-008 | Finance (CA) |
| D-8 | FX rate source at quote and capture | FND-011, PAY-002 | Finance, Eng |
| D-9 | Client referral credit amount (no default in the PRD) | CR-002, FND-006 | Product |
| D-10 | Who "QQD lead" and "supervisor lead" are (not roles in §4.1) | OPS-001, PRJ-007 | Ops |
| D-11 | Admin appointing QQD: §4.2 matrix says yes, FR-AX-003 and §12.1 say founder only | AX-004 | Product |
| D-12 | AC-05 versus the §13.4 DEV note (is legitimate content held then approved, or not held at all?) | CH-001 | Product |
| D-13 | Whether the doer verification selfie is collected; whether the encrypted PAN number is retained for TDS after document deletion | DO-005, PRT-014 | Product, Legal |
| D-14 | Doer country restriction (payouts are India/INR only) | DO-001 | Product |
| D-15 | Scanner, WhatsApp BSP, alert channel and hosting/backup target | FND-004, NT-003, OPS-002 | Ops |

---

## 7. External services to provision

| Service | Used by | Notes |
|---|---|---|
| PostgreSQL (existing) | All | Add the `pg_trgm` extension for search |
| Redis | FND-007, FND-010, CH-005 | Rate limits, queues, socket adapter |
| Private object storage (S3-compatible) | FND-004 | Signed URLs of 15 minutes or less |
| Malware scanner (ClamAV or vendor) | FND-004 | D-15 |
| Razorpay (payments, refunds, disputes webhooks) | PAY-001/002/004, RF-001, RF-003 | Business model disclosure is a pre-launch obligation (§25.2) |
| RazorpayX (contacts, fund accounts, validation, payouts) | DO-006, PO-001, PO-002 | |
| Resend | AUTH-001, NT-002 | Two sender domains |
| WhatsApp Business API | NT-003 | Template approval is a pre-launch obligation |
| Web Push (VAPID) | NT-004 | |
| Anthropic API (Claude Haiku) | CH-001 (exists) | Must be on in production |
| Workspace provider API | PRT-006, PRJ-010 | D-6 |
| Metrics and alerting | OPS-002 | D-15 |

---

## 8. Frontend coordination

Backend tickets follow the PRD. These frontend changes are needed for the screens to use them:

- **AssignX:** replace `src/data/mockData.ts`/`AppContext` usage with PRJ-002, PRJ-003, PRJ-009, PAY-003 and CH-004. Replace the 6-step `CreateWorkFlow` and `QuickCreateModal` with the drafts flow (SUB-001 to 004). Remove the supervisor cards, milestones and budgets, payment methods (PAY-005) and "escrow" copy. Move tokens to cookies (AUTH-003). Use the field-level errors (FND-012). Add the PRD screens the app lacks: credits, flag, rating, cancel, revision count, contact page.
- **Dolancer:** swap `@/lib/supabase` calls for `/api/v1/doer/*`, `/api/v1/tickets`, `/api/v1/notifications` and the chat endpoints (mapping table in `existing-api-inventory.md` §9). Drop `setWorkingDoc` (C-8), the training gate (C-9), the application step (C-11) and the "5% bonus" copy (C-13). Adopt the PRD level ladder (C-10) and the `doerStatus` field from DO-009.
- **Portal and AdminX:** no frontend exists. Portal tickets (PRT-*, QT-*, PO-*, RF-*, SUP-003) and AX-* define proposed contracts that the frontend team should review early.

---

## 9. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| The DM-001 migration touches a model both legacy endpoints and the AssignX UI depend on | Breaks the current AssignX demo | Ship SUB, PRJ and DM together behind a release branch; keep `/work/*` read-only until AX migrates |
| Anonymity leaks through new endpoints | Legal and business-model failure (PRD §2.6) | FND-003 leak test plus the runtime guard in CI before any client or doer endpoint merges |
| TDS and GST rules unconfirmed | Incorrect statutory deductions | Configure from FND-006; D-7 before Phase 7 |
| Screening disabled in production | P0 chat rules unmet | CH-001 boot guard |
| Single payment processor | Largest single point of failure (PRD §25.3) | Abstract the payment provider behind an interface in PAY-001 |
| Dolancer and AssignX both need major frontend work | The backend may finish before the UIs can use it | Agree the contracts in this backlog with frontend leads at the start of each phase |
