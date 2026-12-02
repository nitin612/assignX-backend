# Module Backlog

**Audit date:** 2026-12-01. Pending backend work grouped by module, in the PRD build-stage order (§25.1). Full specifications are in `backend-tickets.md`. Priority: Critical = launch blocker or exploitable defect; High = P0/P1 requirement needed for V1; Medium = P1 or supporting; Low = P2 or nice to have.

## Overview

| Module | Tickets | Critical | High | Medium | Low | PRD stage |
|---|---|---|---|---|---|---|
| Foundation and Security (FND) | 12 | 4 | 7 | 1 | 0 | Stage 1 |
| Authentication and Sessions (AUTH) | 6 | 4 | 2 | 0 | 0 | Stage 1 |
| Data Model Realignment (DM) | 2 | 2 | 0 | 0 | 0 | Stage 1 |
| Task Submission (SUB) | 5 | 4 | 1 | 0 | 0 | Stage 2 |
| Client Project Lifecycle (PRJ) | 12 | 7 | 4 | 1 | 0 | Stages 2, 6 |
| Quoting (QT) | 3 | 1 | 1 | 1 | 0 | Stage 3 |
| Payments and Invoicing (PAY) | 5 | 3 | 1 | 1 | 0 | Stage 3 |
| Supervisor Portal (PRT) | 17 | 9 | 4 | 3 | 1 | Stages 3, 5, 6, 8 |
| Dolancer Doer APIs (DO) | 13 | 7 | 3 | 3 | 0 | Stage 5 |
| Payouts (PO) | 4 | 3 | 0 | 1 | 0 | Stage 7 |
| Refunds and Chargebacks (RF) | 3 | 1 | 1 | 1 | 0 | Stage 7 |
| Support and Tickets (SUP) | 3 | 0 | 3 | 0 | 0 | Stage 8 |
| Client Credits and Referrals (CR) | 2 | 0 | 2 | 0 | 0 | Stage 3, 7 |
| Notifications (NT) | 6 | 2 | 2 | 2 | 0 | Stage 9 |
| Chat (CH) | 5 | 1 | 1 | 2 | 1 | Stage 4 |
| Client Account (ACC) | 2 | 0 | 1 | 1 | 0 | Stage 8 |
| AdminX (AX) | 10 | 1 | 5 | 3 | 1 | Stage 8 |
| Operations (OPS) | 3 | 0 | 2 | 1 | 0 | Stage 8, 10 |
| **Total** | **113** | **49** | **40** | **21** | **3** | |

---

## Foundation and Security (FND)

**Purpose.** Cross-cutting platform controls every other module relies on: authorisation policy, serialisers, private files, audit, config, rate limits, jobs, money types. Contains 4 of the 10 critical security findings.

**Current state.** Guards, Helmet, a global exception filter and the chat policy layer exist. Everything else is missing.

**PRD stage.** Stage 1

| Ticket | Title | Priority | Status |
|---|---|---|---|
| FND-001 | Block privileged-role self-registration on `/auth/register` | Critical | Partially Implemented |
| FND-002 | Server-side permission policy layer and permission-matrix test suite | Critical | Partially Implemented |
| FND-003 | Audience serialisers and internal-field leak test | Critical | Partially Implemented |
| FND-004 | Private file storage, signed URLs and malware scanning | Critical | Partially Implemented |
| FND-005 | Append-only audit log service | High (P0 requirement) | Partially Implemented |
| FND-006 | Business configuration service | High | Not Started |
| FND-007 | Rate limiting for auth, messages, uploads and support | High | Partially Implemented |
| FND-008 | Remove fabricated and demo data from runtime responses | High | Not Started |
| FND-009 | Security configuration hardening | High | Partially Implemented |
| FND-010 | Background job scheduler and idempotent job runner | High | Not Started |
| FND-011 | Money and currency primitives | High | Not Started |
| FND-012 | Field-level validation error contract | Medium | Partially Implemented |

---

## Authentication and Sessions (AUTH)

**Purpose.** Passwordless OTP, surface-scoped sign-in and signup, cookie sessions, and fixes for three exploitable auth defects.

**Current state.** OTP mechanics exist but codes are never sent. Social login and 2FA are exploitable. Tokens are stored unsafely.

**PRD stage.** Stage 1

| Ticket | Title | Priority | Status |
|---|---|---|---|
| AUTH-001 | Deliver email OTP through Resend and harden OTP issuance | Critical | Partially Implemented |
| AUTH-002 | Surface-scoped OTP sign-in and account creation (client, doer, internal) | Critical | Partially Implemented |
| AUTH-005 | Fix 2FA challenge bypass and secret leakage | Critical (security) | Partially Implemented |
| AUTH-006 | Social login: verify provider tokens or disable | Critical (security) | Needs Product Decision |
| AUTH-003 | Session security: HTTP-only cookies and hashed, rotating refresh tokens | High | Partially Implemented |
| AUTH-004 | `GET /auth/session`, `POST /auth/logout-all` and login history | High | Partially Implemented |

---

## Data Model Realignment (DM)

**Purpose.** Bring `projects` and staff to the PRD shape. This blocks almost every project, portal and money ticket.

**Current state.** The `projects` table follows the AssignX milestone UI. Supervisors are a public profile table.

**PRD stage.** Stage 1

| Ticket | Title | Priority | Status |
|---|---|---|---|
| DM-001 | Realign the Project model and lifecycle to PRD §17.4 | Critical (blocks nearly every project ticket) | Partially Implemented |
| DM-002 | Supervisors are users: replace the public `supervisors` profile table | Critical | Partially Implemented |

---

## Task Submission (SUB)

**Purpose.** Anonymous drafts, config-driven question sets, uploads, and account creation at the end of the flow.

**Current state.** The legacy `/work/*` flow contradicts the PRD and bypasses signup rules.

**PRD stage.** Stage 2

| Ticket | Title | Priority | Status |
|---|---|---|---|
| SUB-001 | Category and question-set configuration API | Critical | Partially Implemented |
| SUB-002 | Anonymous server-side drafts | Critical | Partially Implemented |
| SUB-003 | Draft attachments | Critical | Partially Implemented |
| SUB-004 | Draft submission: account details, OTP verification and project creation | Critical | Partially Implemented |
| SUB-005 | Retire legacy `/work/*` endpoints and milestone, phase and budget data | High | Not Started |

---

## Client Project Lifecycle (PRJ)

**Purpose.** State machine, client list and detail, cancel, approve, revise, flag, rate, files, live progress, real-time updates.

**Current state.** Nothing beyond a raw project read. The AssignX screens run on mock data.

**PRD stage.** Stages 2, 6

| Ticket | Title | Priority | Status |
|---|---|---|---|
| PRJ-001 | Project state machine and transition service | Critical | Needs Verification |
| PRJ-002 | Client project list and dashboard attention band | Critical | Not Started |
| PRJ-003 | Client project detail | Critical | Partially Implemented |
| PRJ-004 | Client cancellation before payment | Critical | Not Started |
| PRJ-005 | Delivery approval | Critical | Not Started |
| PRJ-006 | Revision requests and paid change requests | Critical (P0) | Not Started |
| PRJ-009 | Project files: brief and deliverable downloads with approval gating | Critical | Not Started |
| PRJ-007 | Client flags and escalation | High (P1) | Not Started |
| PRJ-008 | Ratings (coordinator and each expert) | High | Not Started |
| PRJ-010 | Live progress for clients: progress, snapshots and the in-app viewer | High | Needs Verification |
| PRJ-012 | Re-quote request after quote expiry | High | Not Started |
| PRJ-011 | Real-time project status events | Medium (P1) | Partially Implemented |

---

## Quoting (QT)

**Purpose.** QQD quote with expiry rules, rate reference, expiry jobs.

**Current state.** Not started.

**PRD stage.** Stage 3

| Ticket | Title | Priority | Status |
|---|---|---|---|
| QT-001 | Set and update a quote (QQD) | Critical | Not Started |
| QT-003 | Quote expiry: reminder, expiry and auto-cancel jobs | High | Not Started |
| QT-002 | Rate reference (advisory) | Medium (P1) | Not Started |

---

## Payments and Invoicing (PAY)

**Purpose.** Razorpay orders, verified webhooks, GST/export invoices, client confirmation polling.

**Current state.** Not started. `payment_methods` is an unrequested feature.

**PRD stage.** Stage 3

| Ticket | Title | Priority | Status |
|---|---|---|---|
| PAY-001 | Create a payment order (Razorpay) with credit redemption | Critical | Not Started |
| PAY-002 | Razorpay payment webhook | Critical | Not Started |
| PAY-003 | GST and export invoicing with credit notes | Critical | Needs Verification |
| PAY-004 | Client-reported payment success, status polling and ops alert | High | Not Started |
| PAY-005 | Decide and remediate client saved payment methods endpoints | Medium | Needs Product Decision |

---

## Supervisor Portal (PRT)

**Purpose.** Queues, assignment, sourcing, offers, redaction, working links, progress, QC, delivery, release, verification, staff, training.

**Current state.** Only the held-message moderation queue exists.

**PRD stage.** Stages 3, 5, 6, 8

| Ticket | Title | Priority | Status |
|---|---|---|---|
| PRT-001 | Portal session and role-scoped queues | Critical | Partially Implemented |
| PRT-002 | Assign a supervisor (QQD) | Critical | Not Started |
| PRT-003 | Doer directory and search (supervisor sourcing) | Critical | Not Started |
| PRT-004 | Offer work to doers (direct offers, multi-doer parts, raise, open pool, self-assign) | Critical | Not Started |
| PRT-005 | Brief redaction for doers | Critical | Not Started |
| PRT-006 | Working link and anonymous workspace identities | Critical | Needs Verification |
| PRT-008 | QC checklist, bounce back and quality reports | Critical | Not Started |
| PRT-009 | Upload deliverables and mark delivered | Critical | Not Started |
| PRT-014 | Doer verification review, identity confirmation and PAN hashing | Critical | Not Started |
| PRT-007 | Supervisor progress updates and snapshots | High | Not Started |
| PRT-010 | Silent payout release after 14 days of client silence | High | Not Started |
| PRT-012 | Flag handling, written plan and silent doer reassignment | High | Not Started |
| PRT-015 | Internal staff management (supervisor and support appointment, verification and people directory) | High | Not Started |
| PRT-011 | Supervisor rating of doers | Medium | Not Started |
| PRT-013 | Project-specific required training | Medium | Not Started |
| PRT-016 | Training module management (QQD) | Medium (P1) | Not Started |
| PRT-017 | Supervisor performance view | Low | Not Started |

---

## Dolancer Doer APIs (DO)

**Purpose.** Every doer endpoint. Dolancer is wired to Supabase today and needs these to re-point.

**Current state.** No doer endpoints exist.

**PRD stage.** Stage 5

| Ticket | Title | Priority | Status |
|---|---|---|---|
| DO-001 | Doer onboarding profile (fields, sub-categories, experience, country and terms) | Critical | Partially Implemented |
| DO-003 | Availability and concurrency auto-busy | Critical | Not Started |
| DO-005 | Verification submission (PAN, photo ID) | Critical | Not Started |
| DO-006 | Payout methods (UPI and bank) with verification, OTP change and 24h hold | Critical | Not Started |
| DO-007 | Project offers: list, accept and decline (with cap, verification and terms reconfirmation) | Critical | Not Started |
| DO-009 | Doer projects and lifecycle (list, detail, start, stage note, submit) | Critical | Not Started |
| DO-010 | Earnings: balances, payout history, statements and TDS certificates | Critical | Not Started |
| DO-002 | Doer portfolio items | High | Not Started |
| DO-004 | Readiness checklist (non-blocking) | High | Not Started |
| DO-011 | Levels, ratings and progression | High | Not Started |
| DO-008 | Open pool listings and claims (fallback) | Medium (P1) | Not Started |
| DO-012 | Doer referrals (code, invitees, bonus and fraud controls) | Medium (P1) | Not Started |
| DO-013 | Doer training (browse, complete, assessments) | Medium | Not Started |

---

## Payouts (PO)

**Purpose.** QQD disbursement with cumulative-FY TDS, RazorpayX, reserve, doer balances.

**Current state.** Balance columns exist and are never written.

**PRD stage.** Stage 7

| Ticket | Title | Priority | Status |
|---|---|---|---|
| PO-001 | Disbursement queue and payout execution with cumulative-FY TDS (QQD) | Critical | Not Started |
| PO-002 | RazorpayX webhook, failure retry and UPI-to-bank reroute | Critical | Not Started |
| PO-004 | Doer earnings ledger and balance transitions | Critical | Not Started |
| PO-003 | Chargeback reserve (10% of margin, 90 days) | Medium (P1) | Not Started |

---

## Refunds and Chargebacks (RF)

**Purpose.** Support recommends and QQD executes, liability decisions, chargeback evidence.

**Current state.** Not started.

**PRD stage.** Stage 7

| Ticket | Title | Priority | Status |
|---|---|---|---|
| RF-001 | Refund request, Support recommendation and QQD execution | Critical | Not Started |
| RF-002 | Liability determination and doer payout outcome | High | Not Started |
| RF-003 | Chargeback handling and evidence pack | Medium | Not Started |

---

## Support and Tickets (SUP)

**Purpose.** PRD ticket model with threads, public contact form, portal ticket desk with SLAs.

**Current state.** A minimal ticket table with demo seeding.

**PRD stage.** Stage 8

| Ticket | Title | Priority | Status |
|---|---|---|---|
| SUP-001 | Ticket model rework and requester endpoints (client and doer) with message threads | High | Partially Implemented |
| SUP-002 | Public contact form (AssignX and Dolancer) | High (contact page is P0) | Not Started |
| SUP-003 | Portal ticket management, internal notes, SLA and Support in the client thread | High | Not Started |

---

## Client Credits and Referrals (CR)

**Purpose.** Referral-only credits, the 30% cap (in PAY-001), fraud controls.

**Current state.** Columns only.

**PRD stage.** Stage 3, 7

| Ticket | Title | Priority | Status |
|---|---|---|---|
| CR-001 | Client credits balance, referral code and ledger | High | Partially Implemented |
| CR-002 | Client referral attribution, credit issuance and fraud controls | High | Not Started |

---

## Notifications (NT)

**Purpose.** Dispatch engine, Resend, WhatsApp, push, batching and quiet hours, preferences.

**Current state.** In-app read and list only, with fabricated seed data.

**PRD stage.** Stage 9

| Ticket | Title | Priority | Status |
|---|---|---|---|
| NT-001 | Notification engine and in-app API aligned to both frontends | Critical | Partially Implemented |
| NT-002 | Email delivery through Resend | Critical | Not Started |
| NT-003 | WhatsApp Business notifications (template-only) with email fallback | High | Not Started |
| NT-006 | Notification preferences for clients and doers aligned to the PRD | High | Partially Implemented |
| NT-004 | Web push notifications | Medium | Not Started |
| NT-005 | Chat notification batching, unread-30-minute email and quiet hours | Medium | Not Started |

---

## Chat (CH)

**Purpose.** Close the remaining gaps in an otherwise strong module.

**Current state.** About 85% done (see `project-audit.md` §2.3).

**PRD stage.** Stage 4

| Ticket | Title | Priority | Status |
|---|---|---|---|
| CH-001 | Make AI screening mandatory in production and add a screening evaluation suite | Critical | Partially Implemented |
| CH-002 | Wire lifecycle system messages | High | Partially Implemented |
| CH-003 | Moderation SLA alerting and held-queue metrics | Medium | Not Started |
| CH-004 | Conversation inbox and unread state (both surfaces) | Medium | Not Started |
| CH-005 | Socket.IO horizontal scaling (Redis adapter) | Low | Not Started |

---

## Client Account (ACC)

**Purpose.** PRD-aligned settings and account deletion.

**Current state.** Settings exist, shaped by the AssignX enterprise UI.

**PRD stage.** Stage 8

| Ticket | Title | Priority | Status |
|---|---|---|---|
| ACC-002 | Client account deletion | High | Not Started |
| ACC-001 | Client profile settings aligned to the PRD | Medium | Partially Implemented |

---

## AdminX (AX)

**Purpose.** Overview, P&L, ledger, roles, bans, config, audit, exports, people, analytics.

**Current state.** Not started. No frontend.

**PRD stage.** Stage 8

| Ticket | Title | Priority | Status |
|---|---|---|---|
| AX-004 | Role appointment and revocation (founder only for QQD and Admin) | Critical (P0) | Not Started |
| AX-001 | Operational overview | High | Not Started |
| AX-003 | Project ledger (full lifecycle and money trail) | High (P0) | Not Started |
| AX-005 | Bans, removals and blacklist | High | Not Started |
| AX-006 | Business configuration administration | High (P0) | Not Started |
| AX-007 | Audit log viewer | High | Not Started |
| AX-002 | Profit and loss with breakdowns | Medium (P1) | Not Started |
| AX-008 | Financial exports (ledger, TDS, GST, reconciliation) | Medium (P1) | Not Started |
| AX-009 | People directory (all clients, doers and staff) | Medium | Not Started |
| AX-010 | AdminX analytics (funnel, acquisition, conversion, retention) | Low | Needs Verification |

---

## Operations (OPS)

**Purpose.** SLA monitor, alerting and metrics, retention jobs.

**Current state.** Not started.

**PRD stage.** Stage 8, 10

| Ticket | Title | Priority | Status |
|---|---|---|---|
| OPS-001 | Stalled-project and queue-SLA monitor | High | Not Started |
| OPS-002 | Operational alerting and service metrics | High | Not Started |
| OPS-003 | Data retention and deletion jobs | Medium | Not Started |
---

## Deliberately not ticketed

| Item | Source | Reason |
|---|---|---|
| Doer "application" with bio and approval | DL `features/profile/ProfilePage.tsx` (`submitApplication`) | Not in the PRD. §10.2 onboarding has no application step, and FR-DO-001 forbids pending-approval walls (Conflict C-11). |
| Claim-pool head-start window by level | DL `features/pool/api.ts` comments (`claim_pool_config.head_start_minutes`) | Not in the PRD (Conflict C-14). |
| Milestones, phases, client budgets, milestone payments | AX `types/index.ts`, `PayMilestoneModal.tsx`, backend `Milestone`/`ProjectPhase` | Contradict PRD §2.1 and §14 (Conflict C-1). Retired by SUB-005 and DM-001. |
| Named supervisor cards and account manager | AX `SupervisorCard.tsx`, backend `/users/me` | Contradict BR-003 (Conflict C-2). Removed by DM-002 and FND-008. |
| Calendar reminders | DL `features/calendar/*` | Stored client-side (`ics.ts`, local reminders). No backend need identified. Project deadlines come from DO-009 and PRJ-002. |
| Marketing copy audit (testimonials, statistics, vendor name, "escrow" in UI) | DL `TestimonialsSection.tsx`, `NetworkNumbers.tsx`; AX landing components | Frontend copy work (BR-033 to 036). The backend part is FND-008. |
| Accessibility, motion, Lighthouse, responsive layout | PRD §7.3, §20.3, §20.6 | Frontend only. |
| Analytics event tracking (separate properties per brand) | PRD §21.1 to §21.4 | Frontend tag implementation. The server-side funnel is AX-010 (Needs Verification). |
