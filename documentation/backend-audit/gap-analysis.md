# Gap Analysis

**Audit date:** 2026-12-01. Every PRD requirement with a backend footprint is listed with its verified status and the ticket that closes it. Requirements that are purely frontend (layout, motion, copy) are marked **FE** and get no backend ticket.

Status legend: **Done**, meaning verified in code. **Partial**, meaning some logic exists and the ticket covers only the remainder. **Missing**, meaning no code exists. **FE**, meaning frontend-only. **NV**, meaning Needs Verification (see `project-audit.md` §6). **Conflict**, meaning code or a frontend contradicts the PRD.

---

## 1. Summary

| Group | Total | Done | Partial | Missing | FE only | NV |
|---|---|---|---|---|---|---|
| FR-MK (marketing) | 10 | 0 | 1 | 2 | 7 | 0 |
| FR-SU (submission) | 12 | 0 | 4 | 8 | 0 | 0 |
| FR-PR (project) | 12 | 0 | 3 | 9 | 0 | 0 |
| FR-DO (Dolancer) | 18 | 0 | 2 | 15 | 1 | 0 |
| FR-SV (portal) | 14 | 1 | 1 | 12 | 0 | 0 |
| FR-AX (AdminX) | 8 | 0 | 1 | 7 | 0 | 0 |
| FR-CH (chat) | 13 | 10 | 3 | 0 | 0 | 0 |
| FR-PY / FR-PO (money) | 14 | 0 | 0 | 14 | 0 | 0 |
| FR-CR (credits) | 7 | 0 | 0 | 7 | 0 | 0 |
| FR-NT (notifications) | 9 | 0 | 1 | 8 | 0 | 0 |
| **Total FR** | **117** | **11** | **16** | **82** | **8** | **0** |

Requirements marked NV in the tables below are counted under Missing or Partial. Their verification items are listed in `project-audit.md` §6.

Business rules: 38. Done 4 (BR-014, BR-016, BR-017 server side, BR-026). Partial 9. Missing 20. Copy/FE only 5.
Acceptance criteria: 36. Passable today: AC-06, AC-07, AC-08, AC-29 (only when screening is enabled), AC-12 (partial: the register path only), AC-14 (chat only). Every other AC is blocked.

---

## 2. Functional requirements

### 2.1 Marketing site (PRD §7)

| ID | Requirement | Status | Evidence / gap | Ticket |
|---|---|---|---|---|
| FR-MK-001 | Accept a free-text description without auth | Missing | No anonymous draft endpoint. `/work/requests/quick` requires guest credentials in the same call. | SUB-002 |
| FR-MK-002 | Hero text carries into the description | FE | Frontend carries it. Backend accepts it as `description` on the draft. | SUB-002 |
| FR-MK-003 | No fabricated statistics, testimonials or ratings | Partial (Conflict) | Backend serves fake supervisor ratings (`/work/categories`, `prisma/seed.ts`). Dolancer `TestimonialsSection.tsx` and `NetworkNumbers.tsx` need a copy audit (FE). | SUB-001, FND-008 |
| FR-MK-004 | No prices for any category | Conflict | `/work/templates` returns `budget` values. | SUB-005 |
| FR-MK-005 | Category cards route with the category preselected | FE | Needs category slugs from config. | SUB-001 |
| FR-MK-006 to 010 | Responsive, Lighthouse, reduced motion, legal footer, dashboard link | FE | | None |

### 2.2 Submission (PRD §8)

| ID | Requirement | Status | Evidence / gap | Ticket |
|---|---|---|---|---|
| FR-SU-001 | No auth until the final account step | Missing | Upload and create need a JWT. Quick-create bundles credentials. | SUB-002, SUB-003, SUB-004 |
| FR-SU-002 | Server-side draft from step 1, restored on return | Missing | Drafts are `projects` rows owned by a logged-in user. No anonymous token. | SUB-002 |
| FR-SU-003 | Question sets rendered from config | Missing | Hard-coded categories with no questions. | SUB-001, FND-006 |
| FR-SU-004 | File type, size, total and count limits, server side | Partial | 50MB multer limit only. No allowlist, count or total. | SUB-003, FND-004 |
| FR-SU-005 | Virus scan every upload | Missing | | FND-004 |
| FR-SU-006 | Private storage with signed URLs under 15 minutes | Partial | Chat files are private. Brief files are public under `/uploads`. No signed URLs. | FND-004 |
| FR-SU-007 | Block account where the email or phone exists on another surface | Partial | Correct in `/auth/register`. Bypassed by `/work/requests/quick` (phone) and `/auth/social`. | SUB-004, AUTH-002, AUTH-006 |
| FR-SU-008 | Reject under-18 | Partial | Only when DOB is supplied. DOB is optional, and quick-create has no DOB. | SUB-004, AUTH-002 |
| FR-SU-009 | Explicit Terms and Refund Policy acceptance | Missing | Not captured or stored. | SUB-004 |
| FR-SU-010 | Idempotency key on project creation | Missing | | SUB-004 |
| FR-SU-011 | Category change clears answers, keeps description, files and timeline | Missing | | SUB-002 |
| FR-SU-012 | Delete drafts and attachments 30 days after last change | Missing | No job runner. | SUB-002, FND-010 |

### 2.3 Client project (PRD §9)

| ID | Requirement | Status | Evidence / gap | Ticket |
|---|---|---|---|---|
| FR-PR-001 | Project visible only to its owner | Partial | `getWorkRequest` lets every staff role through, including SUPERVISOR for any project and SUPPORT. Chat is correct. | PRJ-003, FND-002 |
| FR-PR-002 | Another client's project returns 404, not 403 | Partial (Conflict) | Work module returns 403. Chat returns 404. | PRJ-003 |
| FR-PR-003 | Server-side transition table | Missing (NV) | No state machine. Transitions are set ad hoc. | PRJ-001, DM-001 |
| FR-PR-004 | Self-serve cancel only before payment | Missing | | PRJ-004 |
| FR-PR-005 | Viewer strips author, comment and revision metadata | Missing (NV) | | PRJ-010 |
| FR-PR-006 | Workspace URL never in a client response | Missing | No serialiser layer. `ProjectDoer.workingLink` exists but has no exclusion test. | FND-003 |
| FR-PR-007 | Deliverables downloadable only after approval | Missing | | PRJ-009 |
| FR-PR-008 | At most 3 flags | Missing | | PRJ-007 |
| FR-PR-009 | 3 free revisions, then paid re-quote | Missing | | PRJ-006 |
| FR-PR-010 | No doer identity, payout or margin in client responses | Missing (Conflict) | Supervisor PII is exposed today. No serialiser or test. | FND-003, DM-002 |
| FR-PR-011 | Project page updates in place on status change | Missing | Socket gateway carries chat only. | PRJ-011 |
| FR-PR-012 | Deadlines stored in UTC | Partial | `deadlineDate` is a `@db.Date` with no time and no timezone. | DM-001 |

### 2.4 Dolancer (PRD §10)

| ID | Requirement | Status | Evidence / gap | Ticket |
|---|---|---|---|---|
| FR-DO-001 | Onboarding ends in a working dashboard, no pending-approval screen | Missing | No doer API. Dolancer has an application-approval step (Conflict C-11). | DO-001, DO-004 |
| FR-DO-002 | Block doer signup where the email or phone exists elsewhere | Partial | Only through `/auth/register` with `role:DOER`. No doer OTP signup. | AUTH-002, DO-001 |
| FR-DO-003 | 18+ | Partial | Optional DOB. Dolancer validates DOB client-side only and does not store it (`CountryOnboardingPage.tsx:66`). | AUTH-002, DO-001 |
| FR-DO-004 | Verification needs PAN, photo ID and payout details | Missing | | DO-005, DO-006 |
| FR-DO-005 | PAN hashed and raw document deleted within 30 days | Missing | `panHash` column only. | PRT-014, OPS-003 |
| FR-DO-006 | No offers until verified | Missing | | PRT-004, DO-007 |
| FR-DO-007 | Training never gates at platform level | Missing (Conflict) | Dolancer and its Supabase RPC gate claiming on training. | DO-007, DO-004 |
| FR-DO-008 | At most 3 concurrent projects | Missing | | DO-007, DO-003 |
| FR-DO-009 | Multi-doer project is one slot per doer | Missing | | DO-007 |
| FR-DO-010 | Briefs redacted of client identity | Missing | | PRT-005 |
| FR-DO-011 | No client price or margin in doer responses | Missing | | FND-003, DO-009 |
| FR-DO-012 | Cannot start without a working link | Missing | | DO-009, PRT-006 |
| FR-DO-013 | Payout within 24h of approval or release | Missing | | PO-001, OPS-001 |
| FR-DO-014 | Cumulative-FY TDS shown separately | Missing (NV threshold) | `fyPaidTotalInr` column only. | PO-001, DO-010 |
| FR-DO-015 | Level progression needs both project count and rating | Missing (Conflict C-10) | | DO-011 |
| FR-DO-016 | Referral bonus after the referred doer's first approved project | Missing | | DO-012 |
| FR-DO-017 | The word escrow is never used | FE plus backend copy | Backend strings and fields include "escrow". | FND-008 |
| FR-DO-018 | IP and NDA accepted at signup and reconfirmed per project | Missing | `termsAcceptedVersion` and `ProjectDoer.termsAcceptedAt` columns exist but nothing writes them. | DO-001, DO-007 |

### 2.5 Supervisor Portal (PRD §11)

| ID | Requirement | Status | Evidence / gap | Ticket |
|---|---|---|---|---|
| FR-SV-001 | Navigation and actions scoped to the role segment | Missing | | PRT-001, FND-002 |
| FR-SV-002 | Only QQD sets quotes | Missing | | QT-001 |
| FR-SV-003 | Only QQD executes disbursements and refunds | Missing | | PO-001, RF-001 |
| FR-SV-004 | Disbursements logged immutably | Missing | | PO-001, FND-005 |
| FR-SV-005 | Block a quote whose computed expiry is past | Missing | | QT-001 |
| FR-SV-006 | Rate reference advisory, never auto-fills | Missing | | QT-002 |
| FR-SV-007 | Cannot assign a doer without a working link | Missing | | PRT-006 |
| FR-SV-008 | Open pool only after 2 failed direct offers | Missing | | PRT-004, DO-008 |
| FR-SV-009 | Held messages actionable by Supervisor, Support and QQD | **Done** | `chat.controller.ts` moderation endpoints with role guard and policy. | None |
| FR-SV-010 | Delivery needs a completed QC checklist and at least one deliverable | Missing | | PRT-008, PRT-009 |
| FR-SV-011 | Support reads all projects and chat, cannot move money | Partial | Chat: Support reads all. Work module: Support can read projects. Money endpoints do not exist yet. | FND-002, PRT-001 |
| FR-SV-012 | Ticket reference, category, priority, owner, resolution | Missing | | SUP-001, SUP-003 |
| FR-SV-013 | QQD creates, publishes and archives training | Missing | | PRT-016 |
| FR-SV-014 | QQD verifies supervisors directly | Missing | | PRT-015 |

### 2.6 AdminX (PRD §12)

| ID | Requirement | Status | Evidence / gap | Ticket |
|---|---|---|---|---|
| FR-AX-001 | Project ledger with lifecycle and money history | Missing | | AX-003 |
| FR-AX-002 | P&L with breakdowns | Missing | | AX-002 |
| FR-AX-003 | Only the founder appoints or revokes QQD and Admin | Missing (Conflict) | Self-registration of any role is possible today. | FND-001, AX-004 |
| FR-AX-004 | Append-only audit log | Partial | Table exists. Written on two actions only. No immutability. | FND-005, AX-007 |
| FR-AX-005 | All business config editable without a release | Missing | | FND-006, AX-006 |
| FR-AX-006 | Doer removal pays out the cleared balance | Missing | | AX-005 |
| FR-AX-007 | Financial exports | Missing | | AX-008 |
| FR-AX-008 | SLA breaches on the overview | Missing | | AX-001, OPS-001 |

### 2.7 Chat (PRD §13)

| ID | Requirement | Status | Evidence / gap | Ticket |
|---|---|---|---|---|
| FR-CH-001 | One client and one internal channel per project | Done | `(project_id, channel)` structure. | None |
| FR-CH-002 | Channel persists across the QQD to Supervisor handover | Done | Same thread. QQD and Supervisor both post as COORDINATOR. Depends on DM-002 for supervisor access via a user id. | DM-002 (access wiring) |
| FR-CH-003 | Coordinator and Support never screened | Done | `chat-screening.service.ts:50-51` | None |
| FR-CH-004 | Expert screened for contact details and identity | Partial | Logic done. Off by default. | CH-001 |
| FR-CH-005 | Client screened for contact details only | Partial | Same. | CH-001 |
| FR-CH-006 | Held before delivery | Done | PENDING then screen then publish. | None |
| FR-CH-007 | Held message renders nothing to the recipient | Done | Serialiser filters it. | None |
| FR-CH-008 | No contact warning to the client | Done (server) | No such copy on the server. | None |
| FR-CH-009 | LLM, not regex alone | Done | | None |
| FR-CH-010 | Fails closed | Partial | Fails closed only when enabled. With screening disabled, everything is delivered. | CH-001 |
| FR-CH-011 | Actionable within 15 minutes, QQD covers | Done (permissions). SLA alerting missing. | | CH-003 |
| FR-CH-012 | Full history retained | Done | | None |
| FR-CH-013 | Doers see each other as discipline plus doer code | Done | | None |

### 2.8 Money (PRD §14)

| ID | Requirement | Status | Ticket |
|---|---|---|---|
| FR-PY-001 | Paid in full before work | Missing | PRJ-001, PAY-002 |
| FR-PY-002 | Razorpay order server-side only | Missing | PAY-001 |
| FR-PY-003 | Webhook signature verified first | Missing | PAY-002 |
| FR-PY-004 | Status advances only on `payment.captured` | Missing | PAY-002 |
| FR-PY-005 | Idempotent by event id | Missing | PAY-002 |
| FR-PY-006 | Integer minor units plus currency code | Missing. `Project.currency = "INR (₹)"` and `estimatedBudget` default 75000 have no unit. | FND-011, DM-001 |
| FR-PY-007 | INR equivalent and FX at capture | Missing (NV source) | PAY-002 |
| FR-PY-008 | GST or export invoice on capture | Missing (NV rates) | PAY-003 |
| FR-PY-009 | Gapless invoice numbers per FY | Missing | PAY-003 |
| FR-PO-001 | Payout only by QQD after approval or release | Missing | PO-001 |
| FR-PO-002 | Cumulative-FY TDS | Missing | PO-001 |
| FR-PO-003 | PAN on file before payout | Missing | PO-001, DO-005 |
| FR-PO-004 | 10% margin reserve for 90 days | Missing | PO-003 |
| FR-PO-005 | Immutable payout log | Missing | PO-001, FND-005 |

### 2.9 Credits (PRD §15)

| ID | Requirement | Status | Ticket |
|---|---|---|---|
| FR-CR-001 | Credits by referral only, never purchased | Missing (`creditBalanceInr` column only) | CR-001, CR-002 |
| FR-CR-002 | Issued after the referred client's first approved project | Missing | CR-002 |
| FR-CR-003 | INR denominated, converted at the quote FX | Missing | PAY-001 |
| FR-CR-004 | At most 30% of a quote | Missing | PAY-001 |
| FR-CR-005 | Returned on refund | Missing | RF-001 |
| FR-CR-006 | Self-referral rejected (email, phone, device) | Missing | CR-002 |
| FR-CR-007 | Doer cash bonus after the first approved project | Missing | DO-012 |

### 2.10 Notifications (PRD §16)

| ID | Requirement | Status | Ticket |
|---|---|---|---|
| FR-NT-001 | In-app for every matrix event | Partial (storage, list and read exist; no dispatch; demo seeding) | NT-001 |
| FR-NT-002 | Per-channel opt-outs | Missing (flags stored, never consulted) | NT-006, NT-001 |
| FR-NT-003 | In-app cannot be disabled | Missing | NT-006 |
| FR-NT-004 | WhatsApp templates only | Missing | NT-003 |
| FR-NT-005 | No doer identity, payout or margin | Missing (no templates) | NT-001 |
| FR-NT-006 | One message per channel per event | Missing | NT-001 |
| FR-NT-007 | Chat batching | Missing | NT-005 |
| FR-NT-008 | Quiet hours | Missing | NT-005 |
| FR-NT-009 | Every send logged | Missing | NT-001 |

---

## 3. Business rules (PRD §19)

| BR | Rule | Status | Ticket |
|---|---|---|---|
| BR-001 | Doer never learns client identity | Partial: chat serialiser done; briefs and doer project API missing | PRT-005, FND-003, DO-009 |
| BR-002 | Client never learns doer identity | Partial: chat done; supervisor PII exposed | FND-003, DM-002 |
| BR-003 | Labels Coordinator / Expert / Support | Partial: chat done; work module exposes names | SUB-001, PRJ-003 |
| BR-004 | Internal fields never in client or doer responses | Missing | FND-003 |
| BR-005 | Payment before work | Missing | PRJ-001 |
| BR-006 | In progress only on a verified webhook | Missing | PAY-002 |
| BR-007 | Payout only after approval or 14-day release | Missing | PO-001, PRT-010 |
| BR-008 | Only QQD sets quotes or moves money | Missing | QT-001, PO-001, RF-001 |
| BR-009 | Self-cancel only before payment | Missing | PRJ-004 |
| BR-010 | Refunds never self-serve | Missing | RF-001 |
| BR-011 | Approval irreversible | Missing | PRJ-005 |
| BR-012 | 3 revisions | Missing | PRJ-006 |
| BR-013 | 3 flags | Missing | PRJ-007 |
| BR-014 | Coordinator and Support never screened | **Done** | None |
| BR-015 | LLM screening, fail closed | Partial (default off) | CH-001 |
| BR-016 | Held message invisible to the recipient | **Done** | None |
| BR-017 | No contact warning | **Done** (server) | None |
| BR-018 | Company workspace only | Missing (Conflict C-8) | PRT-006 |
| BR-019 | Viewer strips authorship | Missing (NV) | PRJ-010 |
| BR-020 | Workspace URL never in a client response | Missing | FND-003 |
| BR-021 | At most 3 concurrent doer projects | Missing | DO-007 |
| BR-022 | Training never gates | Missing (Conflict C-9) | DO-007 |
| BR-023 | No offers until verified | Missing | PRT-004 |
| BR-024 | PAN hashed, raw document deleted within 30 days | Missing | PRT-014, OPS-003 |
| BR-025 | Cumulative-FY TDS | Missing | PO-001 |
| BR-026 | Email and phone unique across roles | **Done** (DB constraint). The error-message path is partial. | AUTH-002 |
| BR-027 | 18+ | Partial | AUTH-002, SUB-004, DO-001 |
| BR-028 | Credits by referral only, 30% cap | Missing | CR-002, PAY-001 |
| BR-029 | Integer minor units | Missing | FND-011, DM-001 |
| BR-030 | Gapless invoices | Missing | PAY-003 |
| BR-031 | Money and privileged actions logged immutably | Partial | FND-005 |
| BR-032 | Deadlines in UTC | Partial | DM-001 |
| BR-033 to 036 | Copy rules (no fabricated data, vendor name, absolute promises) | FE plus FND-008 for backend-sourced data | FND-008 |
| BR-034 | The word escrow is not used | Conflict (backend fields and strings) | FND-008, NT-006 |
| BR-037 | Removed doer always paid | Missing | AX-005 |
| BR-038 | Academic work declined | Operational policy (no backend rule). The QQD can cancel with a reason. | QT-001 (cancel-with-reason option) |

## 4. Non-functional requirements with backend scope

| NFR | Status | Ticket |
|---|---|---|
| NFR-004/005/006/009 (latency) | Not measured | OPS-002 |
| NFR-010 TLS | Infrastructure (NV) | FND-009 |
| NFR-011 HTTP-only cookies | Missing (tokens in JSON and localStorage) | AUTH-003 |
| NFR-012 Role and ownership on every endpoint | Partial | FND-002 |
| NFR-013 404 not 403 | Partial | FND-002, PRJ-003 |
| NFR-014/015/016 Private storage, signed URLs, scanning | Missing / Partial | FND-004 |
| NFR-017 Webhook signatures | Missing | PAY-002, PO-002 |
| NFR-019 Rate limiting | Partial (chat only) | FND-007 |
| NFR-020 Column encryption for PAN, payout and ID | Missing | DO-005, DO-006 |
| NFR-021 CSP, HSTS and headers | Partial (Helmet defaults) | FND-009 |
| NFR-022 No internal detail in errors | Done (`global-exception.filter.ts`) | None |
| NFR-023 Leak test | Missing | FND-003 |
| NFR-024 Permission matrix tests | Missing | FND-002 |
| NFR-025 Portal and AdminX IP allowlist | Missing | FND-009 |
| NFR-050/054 Availability and backups | Infrastructure (NV) | OPS-002 |
| NFR-051/052 Idempotent and retried webhooks | Missing | PAY-002, PO-002 |
| NFR-053 Chat offline queue | Done (server idempotency through `clientMessageId`) | None |
| NFR-055 Payment state durable before response | Missing | PAY-002 |
| NFR-056 Stalled-project monitor | Missing | OPS-001 |

---

## 5. Conflicts between the PRD, the backend and the frontends

The PRD wins on every business rule (PRD §25.5 change control). Each conflict below either has a backend ticket that implements the PRD behaviour, or is marked **Needs Product Decision** where the PRD is silent or a frontend adds scope.

| # | Conflict | Source | Resolution in this backlog |
|---|---|---|---|
| C-1 | Client-set budget plus milestone payments, against one fixed QQD quote paid in full | `assign-X/src/types/index.ts` (Milestone, budget), `create-work/CreateWorkFlow.tsx` step 4, `modals/PayMilestoneModal.tsx`; backend `Project.budget*`, `Milestone`, `ProjectPhase` | Backend follows the PRD (DM-001, QT-001, PAY-001). Milestones, phases and budget are deprecated by SUB-005. **The AssignX frontend must be reworked.** |
| C-2 | Named supervisor with avatar, email and phone shown to the client, against the "Coordinator" label | `assign-X/src/components/supervisor/SupervisorCard.tsx`, `services/workService.ts` `mapBackendProjectToFrontend`; backend `/work/categories`, `/work/requests/:id` | Backend follows the PRD (DM-002, FND-003). |
| C-3 | Password, Google/GitHub and 2FA, against passwordless OTP | `assign-X/src/pages/LoginPage.tsx`, `ProfileSettingsPage.tsx`; `Dolancer/src/features/auth/api.ts` (Google, MFA) | OTP is the primary path (AUTH-001/002). Security holes in the existing extras are fixed (AUTH-005/006). **Needs Product Decision** on keeping password, Google or 2FA in V1. |
| C-4 | AssignX category set (9 values) differs from PRD §3.3 | `assign-X/src/types/index.ts` WorkCategory; backend `WorkCategory` enum | PRD categories as config slugs (SUB-001, DM-001). |
| C-5 | Client saved payment methods (card brand, last4, expiry) | `assign-X/src/pages/ProfileSettingsPage.tsx`; `/users/me/payment-methods` | **Needs Product Decision** (PAY-005). Razorpay checkout handles instruments, and NFR-018 forbids card data on company infrastructure. |
| C-6 | Client 6-step create flow with budget and tech fields, against the PRD config question set, urgency and terms | `assign-X/src/pages/create-work/CreateWorkFlow.tsx` | Backend follows the PRD (SUB-001 to 004). |
| C-7 | Dolancer built on Supabase | `Dolancer/src/lib/supabase.ts` and every `features/*/api.ts` | Backend implements the NestJS equivalents (DO-*). **The Dolancer data layer must be re-pointed to `/api/v1`.** |
| C-8 | Doer sets their own working link, against the supervisor creating it in a company workspace | `Dolancer/src/features/work/api.ts` `setWorkingDoc`, `WorkingLinkCard.tsx` | Backend follows the PRD: only the supervisor sets it (PRT-006). The doer endpoint is read-only. |
| C-9 | Training gates claiming | `Dolancer/docs/BACKEND-HANDOFF.md` §4, `features/dashboard/api.ts` `unlocked` requires `trainingDone` | Backend follows the PRD: training never gates (DO-004, DO-007). |
| C-10 | Level ladder: L1/L2 at a 4.7 average, against L1/L2/L3 by project count and a 4.0 average | `Dolancer/src/features/profile/ProfilePage.tsx`; handoff §3 | Backend follows the PRD, with thresholds in config (DO-011, FND-006). |
| C-11 | Doer "application" with bio that needs approval | `Dolancer/src/features/profile/ProfilePage.tsx` `submitApplication`; `fetchGateState` `applicationStatus` | Not in the PRD (§10.2 has no application step). **No ticket.** Recommend the frontend drop it. |
| C-12 | Verification: PAN document plus selfie, against PAN plus government photo ID | `Dolancer/src/features/verification/api.ts` `submitKyc` | Backend accepts PAN number, PAN document and government photo ID per the PRD. Selfie is optional and stored only if product confirms (DO-005, **Needs Product Decision** on the selfie). |
| C-13 | Referral "5% bonus" copy, against ₹100 to ₹200 cash | `Dolancer/src/features/referrals/ReferPage.tsx:75` | Backend follows the PRD (DO-012). Frontend copy must change. |
| C-14 | "Pool" of offers filtered by skill and head-start window | `Dolancer/src/features/pool/api.ts` | Mapped to PRD direct offers (DO-007) plus the fallback open pool (DO-008). Head-start windows are not in the PRD and are not ticketed. |
| C-15 | Escrow wording | Backend `ClientProfile.escrowInvoiceNotify`, `/users/me` `escrowProtection`, AssignX services | Removed (FND-008, NT-006). |
| C-16 | Supervisor auto-assigned at submission | `work.service.ts:351-353` | PRD: QQD assigns after payment (PRT-002). Removed in SUB-005. |
| C-17 | Ticket statuses and categories differ (AssignX: Open, Under Investigation, Resolved; Dolancer: open, pending, resolved, closed) | `assign-X/src/types/index.ts`, `Dolancer/src/types/database.ts` | PRD §11.3 enum, mapped per surface (SUP-001). |
