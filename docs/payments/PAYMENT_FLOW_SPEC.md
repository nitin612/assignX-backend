# Payments: Full Flow Specification & Task Plan

> **Status:** Draft v0.1 · **Owner:** Payments workstream · **Source of truth:** *Assign Experts Platform PRD v1* (sections cited inline as `PRD §x.y`)
>
> This document is the build plan for every rupee that moves through the platform: client payments in, invoices, credits, refunds, chargebacks, doer payouts with TDS, the chargeback reserve, and the ledger.
> It is split into **numbered tasks (`PAY-00` … `PAY-29`)**. Each task can be built, tested and reviewed on its own. Run them in order unless the dependency column says otherwise.

---

## Table of contents

1. [How to use this document](#1-how-to-use-this-document)
2. [Scope](#2-scope)
3. [Money rules that apply to everything](#3-money-rules-that-apply-to-everything)
4. [Module architecture & folder layout](#4-module-architecture--folder-layout)
5. [Dependencies on other modules (contracts)](#5-dependencies-on-other-modules-contracts)
6. [Data model](#6-data-model)
7. [End-to-end flows](#7-end-to-end-flows)
8. [API surface](#8-api-surface)
9. [Webhooks](#9-webhooks)
10. [Pseudocode for the critical paths](#10-pseudocode-for-the-critical-paths)
11. [Edge cases & how each is handled](#11-edge-cases--how-each-is-handled)
12. [Security requirements](#12-security-requirements)
13. [Configuration & secrets](#13-configuration--secrets)
14. [Scheduled jobs](#14-scheduled-jobs)
15. [Testing strategy](#15-testing-strategy)
16. [Task list (PAY-00 … PAY-29)](#16-task-list)
17. [Suggestions](#17-suggestions)
18. [Open questions (please answer inline)](#18-open-questions)
19. [Things to verify against Razorpay docs during implementation](#19-verify-against-razorpay-docs)
20. [Progress tracker](#20-progress-tracker)

---

## 1. How to use this document

- Work **one task at a time**. Example instruction to a developer or to Claude: *"Implement PAY-07 from `docs/payments/PAYMENT_FLOW_SPEC.md`."*
- Every task lists: **depends on**, **PRD refs**, **files**, **steps**, **acceptance criteria**, **tests**. A task is done only when its acceptance criteria pass **and** the [Definition of Done](#definition-of-done-applies-to-every-task) checklist is satisfied.
- Open questions are numbered `Q1…`. Each one has a **default assumption** so work is not blocked. If an answer changes a default, update the affected task before building it.
- Update the [Progress tracker](#20-progress-tracker) when a task is merged.

### Definition of Done (applies to every task)

- [ ] Follows existing structure: `src/modules/<feature>/<feature>.{module,controller,service}.ts`, `dto/` with `class-validator` + `@nestjs/swagger` decorators, `PrismaService` injected, `*.service.spec.ts` with mocked Prisma.
- [ ] **Every new endpoint has full Swagger documentation** so a frontend dev knows what to send and why: `@ApiTags`; `@ApiOperation` with `summary` + a `description` saying who calls it, from which screen, and why; `@ApiBearerAuth`; a request DTO where every field has `@ApiProperty` with `description` (purpose, units: paise / basis points), `example` and allowed range/enum; `@ApiBody` examples for non-trivial payloads; a response **class** DTO (not an interface) in `@ApiOkResponse`/`@ApiCreatedResponse` with a described, exampled property each; `@ApiResponse` for every error status with the reason, using `ApiErrorResponseDto` (`src/common/dto/api-error-response.dto.ts`); `@ApiIdempotencyKeyHeader()` wherever `@IdempotencyKey()` is used. Verify it renders at `/api/v1/docs`. Reference example: `src/modules/payments/ledger/admin-payments-config.controller.ts`.
- [ ] Every new endpoint declares auth (`JwtAuthGuard` + `RolesGuard` + `@Roles(...)`), or is explicitly public with a written reason (webhooks only).
- [ ] Ownership checked server-side; a resource the caller does not own returns **404, never 403** (`PRD FR-PR-002`, `NFR-013`).
- [ ] Responses are built by an explicit mapper (allowlist). **Never return a Prisma entity directly.**
- [ ] No floats anywhere in money code; amounts are integer minor units + currency.
- [ ] Every money movement writes a `transactions` row **and** an `audit_logs` row in the **same DB transaction** as the state change.
- [ ] No external HTTP call (Razorpay/RazorpayX) is made **inside** an open DB transaction.
- [ ] No secrets, card data, full bank/UPI details, PAN, or webhook PII in logs.
- [ ] Unit tests + the relevant security tests from §15 pass. `npm run lint`, `npx tsc --noEmit`, `npm test` are green.
- [ ] Prisma migration committed (never `db push`).

---

## 2. Scope

### In scope (this workstream)

| Area | PRD refs |
|---|---|
| Razorpay order creation (server-side), checkout confirmation, payment webhooks | §14.3, FR-PY-001…005, BR-005, BR-006 |
| Multi-currency (INR, USD, GBP, AUD, EUR, AED, CAD), INR equivalent + FX at capture | §14.2, FR-PY-006/007, AC-25 |
| Credits redemption (30% cap) and referral credit issuance | §15, FR-CR-001…007, AC-23, AC-24 |
| GST tax invoices / export invoices, gapless numbering, credit notes | §14.4, FR-PY-008/009, BR-030, AC-26 |
| Refunds (Support recommends → QQD executes), liability decision → doer payout | §6.6, §11.3, §14.6, BR-010 |
| Chargebacks / disputes, 10% margin reserve held 90 days | §14.6, FR-PO-004 |
| Doer earnings (pending / available / lifetime), disbursement queue, payouts via RazorpayX, TDS on cumulative FY total | §10.7, §11.1 Disbursement, §14.5, FR-PO-001…005, FR-DO-013/014, AC-15…17 |
| 14-day silent payout release | §10.7, BR-007 |
| Doer referral cash bonus | §10.9, §15.2 |
| Immutable ledger, money audit, financial exports | §11.1 Ledger, §12.4, §12.5, BR-031, AC-32 |

### Out of scope (owned elsewhere, consumed via contracts in §5)

- Project lifecycle and status transitions other than `AWAITING_PAYMENT → IN_PROGRESS` and `→ CANCELLED (refunded)`.
- Quoting UI/endpoint and rate reference (**see Q1**: may be assigned to us; optional tasks in Appendix A).
- Notification delivery (email/WhatsApp/push). Payments **emits events**; the Notifications module sends.
- Chat system messages (Payments emits `payment.confirmed`; Chat posts *"Payment confirmed"*).
- Credit purchase, subscriptions, supervisor payroll (PRD §3.2: excluded).

---

## 3. Money rules that apply to everything

| # | Rule | Source |
|---|---|---|
| M1 | Store money as **integer minor units** with an explicit `CurrencyCode`. Never `float`/`number` division in money paths. | BR-029, FR-PY-006 |
| M2 | INR amounts are stored in **paise**. One credit = ₹1 = 100 paise. | §15.1 |
| M3 | FX rates are `Decimal(18,8)` (Prisma `Decimal`), expressed as **INR per 1 unit of the foreign currency**. Conversions use `Prisma.Decimal` math, then round **half-up** to an integer. | §14.2 |
| M4 | Client funds sit in the company current account. The word **"escrow" never appears** in code identifiers that reach a response, copy, emails or docs for users. | BR-034, §14.1 |
| M5 | Status advances to `IN_PROGRESS` **only** from a signature-verified `payment.captured` webhook. Browser-reported success never advances status. | BR-006, FR-PY-004, AC-09 |
| M6 | Only **QQD** (and Admin/Founder per the §4.2 matrix) execute refunds and payouts. Support may only *recommend*. | BR-008, BR-010 |
| M7 | Doer payout only after client approval, or supervisor release 14 days after delivery. | BR-007, AC-15 |
| M8 | TDS is computed on the doer's **cumulative financial-year** total (Indian FY: 1 Apr – 31 Mar, evaluated in `Asia/Kolkata`). | BR-025, AC-17 |
| M9 | Ledger rows, invoices, credit ledger rows and audit rows are **append-only**. Corrections are new reversal rows. | §11.1, BR-031 |
| M10 | Invoice numbers are sequential and gapless per FY; failed payments never consume a number. | BR-030 |
| M11 | Client-facing and doer-facing responses never contain `expectedDoerCostInr`, `marginInr`, doer payout of another party, `supervisorId`, `qqdId`, `workingLink`, `doerId`, `payoutDetailsEncrypted`. | BR-004, AC-02 |
| M12 | Credits cover at most **30%** of a single quote (configurable cap, default 3000 bps). | BR-028, AC-23 |

### Currency table (`src/common/money/currencies.ts`)

| Code | Minor-unit exponent | Notes |
|---|---|---|
| INR | 2 | Settlement currency; doer payouts always INR |
| USD, GBP, AUD, EUR, AED, CAD | 2 | International payments must be enabled on the Razorpay account (**Q19**) |

Keep the exponent in a table even though all are 2 today, so a future currency does not break maths.

---

## 4. Module architecture & folder layout

**Recommendation:** one umbrella `PaymentsModule` under `src/modules/payments/` composed of small, single-purpose sub-modules. Money-in and money-out share the ledger, gateway client and config, so keeping them under one roof avoids circular imports, while sub-modules keep each file small and testable. (Alternatives in §17.)

```
src/
  common/
    money/                              # PAY-02  pure functions, no Nest deps
      currencies.ts
      money.ts                          # toMinor, fromMinor, convert, mulBps, roundHalfUp
      financial-year.ts                 # fyOf(date) -> "2026-27", fyShort -> "26-27", quarterOf()
      money.spec.ts  financial-year.spec.ts
    crypto/                             # PAY-02
      hmac.util.ts                      # hmacSha256Hex, safeEqualHex (timingSafeEqual)
      field-encryption.util.ts          # AES-256-GCM encrypt/decrypt with key id
      *.spec.ts
    decorators/
      idempotency-key.decorator.ts      # PAY-05 reads & validates Idempotency-Key header
  config/
    configuration.ts                    # PAY-01 add `payments` + `razorpay` + `razorpayx` blocks
    env.validation.ts                   # PAY-01 (README already references this file; it does not exist yet)
  modules/
    payments/
      payments.module.ts                # umbrella: imports every sub-module below
      gateway/                          # PAY-04
        razorpay-gateway.module.ts
        razorpay.client.ts              # orders, payments, refunds, disputes (fetch)
        razorpayx.client.ts             # contacts, fund accounts, payouts
        razorpay-signature.service.ts   # webhook + checkout signature verification
        razorpay.types.ts               # narrow types for the fields we use
        testing/fake-razorpay.client.ts
      ledger/                           # PAY-05
        ledger.module.ts
        ledger.service.ts               # append-only transactions + reversals
        money-audit.service.ts          # writes audit_logs for money actions
        outbox.service.ts               # transactional outbox for domain events
        business-config.service.ts      # typed reads of the `config` table with defaults
      credits/                          # PAY-06, PAY-23
        credits.module.ts  credits.controller.ts  credits.service.ts  dto/
      checkout/                         # PAY-07, PAY-11
        checkout.module.ts  checkout.controller.ts  checkout.service.ts  dto/
      webhooks/                         # PAY-08, PAY-09, PAY-10, PAY-15, PAY-16, PAY-21
        webhooks.module.ts
        webhooks.controller.ts          # POST /webhooks/razorpay, /webhooks/razorpayx (public)
        webhook-ingest.service.ts       # verify, dedupe, persist, dispatch
        handlers/
          payment-captured.handler.ts
          payment-failed.handler.ts
          payment-authorized.handler.ts
          order-paid.handler.ts
          refund-events.handler.ts
          dispute-events.handler.ts
          payout-events.handler.ts
      invoices/                         # PAY-12, PAY-13
        invoices.module.ts  invoices.controller.ts  invoices.service.ts
        invoice-number.service.ts  invoice-pdf.service.ts  gst.calculator.ts
      refunds/                          # PAY-14, PAY-15
        refunds.module.ts  refunds.controller.ts  refunds.service.ts  dto/
      disputes/                         # PAY-16
        disputes.module.ts  disputes.service.ts  disputes.controller.ts
      payouts/                          # PAY-17 … PAY-21, PAY-24, PAY-25
        payouts.module.ts
        payout-accounts.service.ts      # RazorpayX contact + fund account
        earnings.service.ts             # pending/available accrual
        tds.service.ts                  # cumulative FY TDS engine
        payouts.service.ts              # execution, retry, reversal
        portal-payouts.controller.ts    # QQD/Supervisor endpoints
        doer-earnings.controller.ts     # Doer endpoints
        dto/
      reserve/                          # PAY-22
        reserve.module.ts  reserve.service.ts
      reporting/                        # PAY-26
        reporting.module.ts  ledger-report.controller.ts  exports.service.ts
      jobs/                             # PAY-27
        payments.scheduler.ts           # @nestjs/schedule cron + pg advisory locks
      serializers/                      # used by every controller above
        client-payment.mapper.ts
        doer-earnings.mapper.ts
        portal-money.mapper.ts
```

Register `PaymentsModule` in `src/app.module.ts` (one line, same as the existing modules).

### New npm dependencies (to be added in the task that first needs them)

| Package | Task | Why |
|---|---|---|
| `razorpay` (official SDK, pinned exact version) | PAY-04 | Orders, payments, refunds. RazorpayX endpoints may need direct HTTPS calls if the SDK lacks them (verify). |
| `@nestjs/throttler` | PAY-01 | Rate limiting (NFR-019) |
| `@nestjs/schedule` | PAY-27 | Cron jobs |
| `pdfkit` (or similar) | PAY-13 | Invoice PDFs |
| `@aws-sdk/client-s3` + presigner (or provider of choice) | PAY-13 | Private invoice storage + signed URLs (**Q15**) |

---

## 5. Dependencies on other modules (contracts)

Payments **reads** and, in two places, **writes** fields owned by other modules. These contracts must be agreed with the owning teammate.

### 5.1 `projects` (PRD §17.4): fields Payments depends on

| Field | Owner writes | Payments reads | Payments writes |
|---|---|---|---|
| `id`, `code`, `clientId`, `category`, `urgency`, `title` | Projects | ✔ | |
| `status` | Projects | ✔ | **only** `AWAITING_PAYMENT → IN_PROGRESS` (capture) and `→ CANCELLED` with `cancellationReason = REFUNDED` (full refund) |
| `quoteAmount` (minor), `quoteCurrency`, `quoteAmountInr` (paise), `quoteExpiresAt`, `quoteNote` | QQD / Projects | ✔ | |
| **`quoteVersion`** *(new, Int, +1 on every quote set/update)* | QQD / Projects | ✔ | |
| `expectedDoerCostInr` | QQD | ✔ (margin) | |
| `creditsAppliedInr`, `razorpayOrderId`, `razorpayPaymentId`, `invoiceNumber`, `fxRate`, `paidAt` | | | ✔ (capture handler only) |
| `marginInr`, `payoutReleasedAt` | | | ✔ (payout finalisation / silent release) |
| `deliveredAt`, `approvedAt`, `cancelledAt` | Projects | ✔ | `cancelledAt` on refund cancel |

**If the Projects module does not exist when PAY-03 starts** (it does not exist today), PAY-03 creates the full `Project` and `ProjectDoer` models exactly as PRD §17.4/§17.5 (+ `quoteVersion`). **See Q1.**

> **Reconciled with the Work/Chat modules (merge of 2026-12-04).** The Work module (`20261117090000_work_module_projects`) and Chat module (`20261117090100_chat_module`) now own `projects` and `project_doers`. PAY-03's migration `20261201120000_payments_foundation` therefore **extends** them instead of creating them. Code for later PAY tasks must use these actual names:
>
> | Spec name | Actual field / value |
> |---|---|
> | `Project.code` | `Project.projectCode` (`project_code`) |
> | `Project.category` (string) | `WorkCategory` enum |
> | `Project.status` | `ProjectStatus` = Work values (`DRAFT, UNDER_REVIEW, IN_PROGRESS, IN_REVIEW, COMPLETED, CANCELLED`) **plus** Payments values (`AWAITING_QUOTE, AWAITING_PAYMENT, DELIVERED, REVISION_REQUESTED`). Agree the canonical lifecycle with the Projects owner (e.g. `UNDER_REVIEW` vs `AWAITING_QUOTE`, `IN_REVIEW` vs `DELIVERED`). |
> | Quote and payments fields in the table above, `urgency`, `cancellationReason`, `deliveredAt/approvedAt/cancelledAt` | added to `projects` by PAY-03 as specified |
> | `ProjectDoer.status` | Chat's `ProjectDoerStatus` (`OFFERED, ACCEPTED, DECLINED, EXPIRED, REMOVED, COMPLETED`); payouts accrue for `ACCEPTED`/`COMPLETED` |
> | `ProjectDoer.liabilityDecision` | nullable `LiabilityDecision` (`NOT_AT_FAULT, PARTIAL, AT_FAULT`); `null` = not yet decided (matches §7.3) |
> | `ProjectDoer.payoutStatus` | `DoerPayoutStatus` (`PENDING, RELEASED, PAID, WITHHELD, FAILED`); `PAID` added by PAY-03. The per-transfer lifecycle is `Payout.status`. |
> | `User` → client projects relation | `User.projects` (relation `"ClientProjects"`) |

### 5.2 `project_doers` (PRD §17.5)

Payments reads `doerId`, `discipline`, `payoutAmountInr`, `status`, `liabilityDecision`; writes `tdsAmountInr`, `netPayoutInr`, `payoutStatus`.

### 5.3 Domain events Payments **consumes** (from Projects / Portal)

| Event | Emitted when | Payments reaction |
|---|---|---|
| `project.delivered` | Supervisor marks delivered | Accrue each accepted doer's payout into `balancePendingInr` (PAY-18) |
| `project.revision_requested` | Client asks for revision | No money change (pending stays pending) |
| `project.approved` | Client approves | Pending → available; create payouts in `AWAITING_EXECUTION`; doer/client referral checks (PAY-18, PAY-23) |
| `project.quote_set` / `project.quote_updated` | QQD sets/edits quote | Supersede open payment orders for the project (PAY-07) |
| `project.cancelled` (pre-payment) | Client/system cancels | Supersede open orders, release credit holds |
| `doer.removed` | AdminX removes doer | Settle cleared balance (PAY-24, BR-037) |

### 5.4 Domain events Payments **emits** (via transactional outbox, PAY-05)

`payment.confirmed`, `payment.failed`, `payment.unapplied_refund_started`, `invoice.issued`, `refund.initiated`, `refund.completed`, `refund.failed`, `credit_note.issued`, `credits.earned`, `payout.sent`, `payout.failed`, `referral_bonus.earned`, `dispute.opened`, `ops.alert` (severity + code).

Consumers: Notifications (copy rules PRD §16.4: **no doer identity, payout or margin** in any client message), Chat (system messages), Projects (queue entry for QQD supervisor assignment).

### 5.5 Other dependencies

- **Auth/Users:** `JwtAuthGuard`, `RolesGuard`, `@Roles`, `CurrentUser` (existing). **Blocked by PAY-00** (security fixes).
- **Config table** (PRD §17.8 `config`): if not present, PAY-03 adds it.
- **Support tickets** (PRD §11.3): refunds reference a ticket id. Existing `support_tickets` table is used until the Support module upgrades it.
- **Doer verification** (Dolancer): owns PAN hashing and capturing payout details; Payments owns turning those into a RazorpayX fund account (PAY-17).

---

## 6. Data model

Conventions match `prisma/schema.prisma`: camelCase fields with `@map("snake_case")`, `@@map("plural_snake")` tables, `String @id @default(uuid()) @db.Uuid`, UPPERCASE enum values, `createdAt/updatedAt` with `@map`.

**Integer width:** per-row amounts use `Int` (max 2,147,483,647 minor units ≈ ₹2.14 crore per row, far above the ₹2k–₹20k project range) with a DB `CHECK (amount >= 0 AND amount <= 2000000000)`. Running totals (`doer_fy_totals`) use `BigInt`. Mappers convert `bigint` to `number` only after asserting `Number.isSafeInteger`.

### 6.1 Enums

```prisma
enum CurrencyCode {
  INR
  USD
  GBP
  AUD
  EUR
  AED
  CAD
}

enum PaymentOrderStatus {
  CREATED       // Razorpay order exists, checkout can open
  ATTEMPTED     // at least one failed attempt seen
  PAID          // captured AND applied to the project
  SUPERSEDED    // quote changed / new order created / project cancelled; credits hold released
  UNAPPLIED     // captured but could not be applied (double pay, superseded, cancelled) -> auto refund
}

enum PaymentStatus {
  AUTHORIZED
  CAPTURED
  FAILED
  PARTIALLY_REFUNDED
  REFUNDED
}

enum WebhookProvider {
  RAZORPAY
  RAZORPAYX
}

enum WebhookEventStatus {
  RECEIVED
  PROCESSED
  IGNORED      // valid but irrelevant event type, or unknown entity (alerted)
  FAILED       // handler threw; Razorpay will retry; we can replay
}

enum LedgerEntryType {
  CLIENT_PAYMENT
  GATEWAY_FEE
  CREDIT_REDEMPTION
  REFUND
  CHARGEBACK
  CHARGEBACK_FEE
  DOER_PAYOUT          // gross
  TDS_WITHHELD
  RESERVE_HOLD
  RESERVE_RELEASE
  RESERVE_CONSUMED
  REFERRAL_BONUS
  REVERSAL             // always points at reversalOfId
}

enum LedgerDirection {
  IN     // money into the company account
  OUT    // money out of the company account
  NONE   // internal/memo movement (reserve, credits, TDS liability)
}

enum InvoiceType {
  TAX_INVOICE     // Indian client, GST charged
  EXPORT_INVOICE  // international client, zero-rated (Q2)
  CREDIT_NOTE     // on refund, references original invoice
}

enum CreditEntryType {
  REFERRAL_EARNED      // +
  HOLD                 // - at order creation
  HOLD_RELEASE         // + order superseded/unapplied
  REFUND_RETURN        // + project refunded (FR-CR-005)
  ADJUSTMENT           // +/- admin, requires reason, audited
}

enum RefundKind {
  FULL
  PARTIAL
}

enum RefundStatus {
  RECOMMENDED   // Support created
  REJECTED      // QQD declined (reason required)
  PROCESSING    // QQD executed; Razorpay call made / in flight
  PROCESSED     // refund.processed webhook
  FAILED        // refund.failed webhook or definite API error
}

enum DisputeStatus {
  OPEN
  UNDER_REVIEW
  ACTION_REQUIRED
  WON
  LOST
  CLOSED
}

enum ReserveStatus {
  HELD
  RELEASED
  CONSUMED
}

enum PayoutKind {
  PROJECT
  REFERRAL_BONUS
  BALANCE_SETTLEMENT   // removed doer (BR-037)
}

enum PayoutStatus {
  AWAITING_EXECUTION   // in QQD disbursement queue
  WITHHELD             // liability decision = at fault (reason required)
  PROCESSING           // QQD executed, RazorpayX call in flight / queued
  PROCESSED            // payout.processed webhook, UTR stored
  FAILED               // failed/rejected; ledger reversed; in retry queue
  REVERSED             // bank reversed after processing; ledger reversed
}

enum PayoutAccountStatus {
  PENDING_VALIDATION
  ACTIVE
  VALIDATION_FAILED
  DISABLED
}

enum ReferralKind {
  CLIENT
  DOER
}

enum ReferralStatus {
  PENDING      // referred user signed up
  FLAGGED      // fraud/velocity rule tripped, needs review
  REWARDED
  REJECTED     // self-referral / duplicate / fraud
}

enum OutboxStatus {
  PENDING
  DISPATCHED
  FAILED
}
```

### 6.2 New models

```prisma
/// One per checkout attempt context. A project can have many; at most one is "live" (CREATED/ATTEMPTED).
model PaymentOrder {
  id                    String             @id @default(uuid()) @db.Uuid
  projectId             String             @map("project_id") @db.Uuid
  clientId              String             @map("client_id") @db.Uuid
  quoteVersion          Int                @map("quote_version")
  currency              CurrencyCode
  quoteAmountMinor      Int                @map("quote_amount_minor")
  quoteAmountInrPaise   Int                @map("quote_amount_inr_paise")
  creditsAppliedPaise   Int                @default(0) @map("credits_applied_paise")
  creditsAppliedMinor   Int                @default(0) @map("credits_applied_minor")
  payableMinor          Int                @map("payable_minor")
  razorpayOrderId       String             @unique @map("razorpay_order_id")
  receipt               String             @unique                     // = id, <= 40 chars
  status                PaymentOrderStatus @default(CREATED)
  idempotencyKey        String             @map("idempotency_key")
  businessGstin         String?            @map("business_gstin")      // §14.4, validated format
  clientReportedAt      DateTime?          @map("client_reported_at")  // browser said "success"
  clientReportedPaymentId String?          @map("client_reported_payment_id")
  supersededAt          DateTime?          @map("superseded_at")
  paidAt                DateTime?          @map("paid_at")
  createdAt             DateTime           @default(now()) @map("created_at")
  updatedAt             DateTime           @updatedAt @map("updated_at")

  payments              Payment[]

  @@unique([clientId, idempotencyKey])
  @@index([projectId, status])
  @@map("payment_orders")
}

/// One per Razorpay payment id that reached us (failed or captured).
model Payment {
  id                        String        @id @default(uuid()) @db.Uuid
  paymentOrderId            String        @map("payment_order_id") @db.Uuid
  paymentOrder              PaymentOrder  @relation(fields: [paymentOrderId], references: [id])
  projectId                 String        @map("project_id") @db.Uuid
  razorpayPaymentId         String        @unique @map("razorpay_payment_id")
  status                    PaymentStatus
  applied                   Boolean       @default(false)  // true = this payment paid the project
  currency                  CurrencyCode
  amountMinor               Int           @map("amount_minor")
  amountRefundedMinor       Int           @default(0) @map("amount_refunded_minor")
  inrEquivalentPaise        Int?          @map("inr_equivalent_paise")
  fxRate                    Decimal?      @map("fx_rate") @db.Decimal(18, 8)
  fxRateSource              String?       @map("fx_rate_source")   // 'RAZORPAY_BASE_AMOUNT' | ... (Q10)
  gatewayFeePaise           Int?          @map("gateway_fee_paise")
  gatewayTaxPaise           Int?          @map("gateway_tax_paise")
  method                    String?                                // card | upi | netbanking | wallet
  international             Boolean       @default(false)
  instrumentFingerprintHash String?       @map("instrument_fingerprint_hash") // fraud: shared card (Q18)
  errorCode                 String?       @map("error_code")
  errorReason               String?       @map("error_reason")
  capturedAt                DateTime?     @map("captured_at")
  createdAt                 DateTime      @default(now()) @map("created_at")
  updatedAt                 DateTime      @updatedAt @map("updated_at")

  @@index([projectId])
  @@map("payments")
}

/// Every webhook we accepted (valid signature). Dedupe key = (provider, eventId).
model WebhookEvent {
  id           String             @id @default(uuid()) @db.Uuid
  provider     WebhookProvider
  eventId      String             @map("event_id")       // X-Razorpay-Event-Id header
  eventType    String             @map("event_type")
  entityId     String?            @map("entity_id")      // pay_xxx / rfnd_xxx / pout_xxx
  payload      Json                                       // MINIMISED: no email/contact/card/vpa (see §12)
  status       WebhookEventStatus @default(RECEIVED)
  attempts     Int                @default(0)
  lastError    String?            @map("last_error")     // error code only, no PII
  receivedAt   DateTime           @default(now()) @map("received_at")
  processedAt  DateTime?          @map("processed_at")

  @@unique([provider, eventId])
  @@index([status, receivedAt])
  @@map("webhook_events")
}

/// PRD §17.8 `transactions`. Append-only (DB trigger). Corrections = REVERSAL rows.
model LedgerTransaction {
  id                  String          @id @default(uuid()) @db.Uuid
  type                LedgerEntryType
  direction           LedgerDirection
  projectId           String?         @map("project_id") @db.Uuid
  userId              String?         @map("user_id") @db.Uuid  // client or doer counterparty
  amountMinor         Int             @map("amount_minor")
  currency            CurrencyCode
  inrEquivalentPaise  Int             @map("inr_equivalent_paise")
  fxRate              Decimal?        @map("fx_rate") @db.Decimal(18, 8)
  provider            String?                                    // RAZORPAY | RAZORPAYX | INTERNAL
  providerRef         String?         @map("provider_ref")       // pay_/rfnd_/pout_/disp_ id
  reversalOfId        String?         @unique @map("reversal_of_id") @db.Uuid
  actorId             String?         @map("actor_id") @db.Uuid  // null = system
  actorRole           String?         @map("actor_role")
  memo                String?
  createdAt           DateTime        @default(now()) @map("created_at")

  @@unique([type, providerRef])        // webhook replays can never double-book (NULLs allowed many)
  @@index([projectId])
  @@index([userId, createdAt])
  @@map("transactions")
}

/// Gapless counter per series per FY. Row-locked during allocation.
model InvoiceSequence {
  id            String   @id @default(uuid()) @db.Uuid
  series        String                         // 'AX' (invoices) | 'CN' (credit notes)
  financialYear String   @map("financial_year") // '2026-27'
  lastNumber    Int      @default(0) @map("last_number")
  updatedAt     DateTime @updatedAt @map("updated_at")

  @@unique([series, financialYear])
  @@map("invoice_sequences")
}

/// Immutable after issue except `pdfStorageKey` (trigger enforces).
model Invoice {
  id                 String       @id @default(uuid()) @db.Uuid
  number             String       @unique                  // e.g. AX/26-27/000123 (<= 16 chars, GST rule)
  type               InvoiceType
  financialYear      String       @map("financial_year")
  sequence           Int
  projectId          String       @map("project_id") @db.Uuid
  clientId           String       @map("client_id") @db.Uuid
  paymentId          String?      @map("payment_id") @db.Uuid
  originalInvoiceId  String?      @map("original_invoice_id") @db.Uuid  // credit notes
  refundId           String?      @unique @map("refund_id") @db.Uuid
  currency           CurrencyCode
  taxableMinor       Int          @map("taxable_minor")
  cgstMinor          Int          @default(0) @map("cgst_minor")
  sgstMinor          Int          @default(0) @map("sgst_minor")
  igstMinor          Int          @default(0) @map("igst_minor")
  totalMinor         Int          @map("total_minor")
  creditsAppliedMinor Int         @default(0) @map("credits_applied_minor")
  amountPaidMinor    Int          @map("amount_paid_minor")
  sacCode            String       @map("sac_code")
  placeOfSupply      String?      @map("place_of_supply")   // state code for India; country for export
  clientGstin        String?      @map("client_gstin")
  isExport           Boolean      @default(false) @map("is_export")
  billingSnapshot    Json         @map("billing_snapshot")  // name, business name, address AT ISSUE TIME
  supplierSnapshot   Json         @map("supplier_snapshot") // legal name, GSTIN, address, LUT no.
  pdfStorageKey      String?      @map("pdf_storage_key")
  issuedAt           DateTime     @default(now()) @map("issued_at")

  @@unique([type, financialYear, sequence])
  @@index([projectId])
  @@map("invoices")
}

/// PRD §17.8 `credits_ledger`. Append-only. client_profiles.credit_balance_inr is a cached sum.
model CreditLedgerEntry {
  id              String          @id @default(uuid()) @db.Uuid
  clientId        String          @map("client_id") @db.Uuid
  type            CreditEntryType
  amountPaise     Int             @map("amount_paise")         // signed: + earn/release, - hold
  balanceAfterPaise Int           @map("balance_after_paise")
  projectId       String?         @map("project_id") @db.Uuid
  paymentOrderId  String?         @map("payment_order_id") @db.Uuid  // HOLD / HOLD_RELEASE only
  refundId        String?         @unique @map("refund_id") @db.Uuid  // REFUND_RETURN only: one per refund
  referralId      String?         @map("referral_id") @db.Uuid
  reason          String
  actorId         String?         @map("actor_id") @db.Uuid
  createdAt       DateTime        @default(now()) @map("created_at")

  @@unique([type, paymentOrderId])   // one HOLD and one HOLD_RELEASE per order max (null for other types)
  @@index([clientId, createdAt])
  @@map("credits_ledger")
}

model Referral {
  id                  String         @id @default(uuid()) @db.Uuid
  kind                ReferralKind
  referrerId          String         @map("referrer_id") @db.Uuid
  referredId          String         @unique @map("referred_id") @db.Uuid
  codeUsed            String         @map("code_used")
  status              ReferralStatus @default(PENDING)
  qualifyingProjectId String?        @map("qualifying_project_id") @db.Uuid
  fraudSignals        Json           @default("[]") @map("fraud_signals")
  rewardPaise         Int?           @map("reward_paise")
  rewardedAt          DateTime?      @map("rewarded_at")
  reviewedBy          String?        @map("reviewed_by") @db.Uuid
  createdAt           DateTime       @default(now()) @map("created_at")
  updatedAt           DateTime       @updatedAt @map("updated_at")

  @@index([referrerId, status])
  @@map("referrals")
}

model Refund {
  id                    String       @id @default(uuid()) @db.Uuid
  projectId             String       @map("project_id") @db.Uuid
  paymentId             String       @map("payment_id") @db.Uuid
  ticketId              String?      @map("ticket_id") @db.Uuid
  kind                  RefundKind
  status                RefundStatus @default(RECOMMENDED)
  currency              CurrencyCode
  amountMinor           Int          @map("amount_minor")
  gatewayFeeRetainedMinor Int        @default(0) @map("gateway_fee_retained_minor")
  inrEquivalentPaise    Int?         @map("inr_equivalent_paise")
  creditsToReturnPaise  Int          @default(0) @map("credits_to_return_paise")
  reason                String
  isAutoUnapplied       Boolean      @default(false) @map("is_auto_unapplied") // double-pay refunds
  recommendedById       String?      @map("recommended_by_id") @db.Uuid      // Support (null if auto)
  recommendedAt         DateTime     @default(now()) @map("recommended_at")
  decidedById           String?      @map("decided_by_id") @db.Uuid          // QQD
  decidedAt             DateTime?    @map("decided_at")
  rejectionReason       String?      @map("rejection_reason")
  razorpayRefundId      String?      @unique @map("razorpay_refund_id")
  failureReason         String?      @map("failure_reason")
  processedAt           DateTime?    @map("processed_at")
  createdAt             DateTime     @default(now()) @map("created_at")
  updatedAt             DateTime     @updatedAt @map("updated_at")

  @@index([status, createdAt])
  @@index([projectId])
  @@map("refunds")
}

model Dispute {
  id                 String        @id @default(uuid()) @db.Uuid
  razorpayDisputeId  String        @unique @map("razorpay_dispute_id")
  paymentId          String        @map("payment_id") @db.Uuid
  projectId          String        @map("project_id") @db.Uuid
  status             DisputeStatus
  currency           CurrencyCode
  amountMinor        Int           @map("amount_minor")
  amountDeductedMinor Int          @default(0) @map("amount_deducted_minor")
  reasonCode         String?       @map("reason_code")
  respondBy          DateTime?     @map("respond_by")
  evidenceSubmittedAt DateTime?    @map("evidence_submitted_at")
  createdAt          DateTime      @default(now()) @map("created_at")
  updatedAt          DateTime      @updatedAt @map("updated_at")

  @@map("disputes")
}

/// PRD §17.8 `reserve_entries`.
model ReserveEntry {
  id           String        @id @default(uuid()) @db.Uuid
  projectId    String        @unique @map("project_id") @db.Uuid
  amountPaise  Int           @map("amount_paise")
  status       ReserveStatus @default(HELD)
  heldAt       DateTime      @default(now()) @map("held_at")
  releaseAt    DateTime      @map("release_at")
  releasedAt   DateTime?     @map("released_at")
  consumedAt   DateTime?     @map("consumed_at")
  disputeId    String?       @map("dispute_id") @db.Uuid

  @@index([status, releaseAt])
  @@map("reserve_entries")
}

/// RazorpayX linkage for a doer's verified payout destination.
model DoerPayoutAccount {
  id                      String              @id @default(uuid()) @db.Uuid
  doerId                  String              @unique @map("doer_id") @db.Uuid
  method                  PayoutMethod                                   // existing enum BANK | UPI
  accountHolderName       String              @map("account_holder_name")
  maskedIdentifier        String              @map("masked_identifier")  // "XXXX1234" / "ab***@okhdfc"
  detailsEncrypted        String              @map("details_encrypted")  // AES-256-GCM, INTERNAL
  encryptionKeyId         String              @map("encryption_key_id")
  bankIdentifierHash      String              @map("bank_identifier_hash") // HMAC for blacklist (§12.3)
  razorpayxContactId      String?             @map("razorpayx_contact_id")
  razorpayxFundAccountId  String?             @unique @map("razorpayx_fund_account_id")
  status                  PayoutAccountStatus @default(PENDING_VALIDATION)
  validatedAt             DateTime?           @map("validated_at")
  createdAt               DateTime            @default(now()) @map("created_at")
  updatedAt               DateTime            @updatedAt @map("updated_at")

  @@map("doer_payout_accounts")
}

/// Cumulative FY totals per doer. Row-locked (FOR UPDATE) during TDS computation.
model DoerFyTotal {
  id                 String   @id @default(uuid()) @db.Uuid
  doerId             String   @map("doer_id") @db.Uuid
  financialYear      String   @map("financial_year")          // '2026-27'
  grossPaidPaise     BigInt   @default(0) @map("gross_paid_paise")
  tdsDeductedPaise   BigInt   @default(0) @map("tds_deducted_paise")
  updatedAt          DateTime @updatedAt @map("updated_at")

  @@unique([doerId, financialYear])
  @@map("doer_fy_totals")
}

/// PRD §17.8 `payouts`. Amount columns immutable after PROCESSING (trigger).
model Payout {
  id                    String       @id @default(uuid()) @db.Uuid
  kind                  PayoutKind
  doerId                String       @map("doer_id") @db.Uuid
  projectDoerId         String?      @map("project_doer_id") @db.Uuid
  projectId             String?      @map("project_id") @db.Uuid
  referralId            String?      @unique @map("referral_id") @db.Uuid
  retryOfId             String?      @unique @map("retry_of_id") @db.Uuid
  status                PayoutStatus @default(AWAITING_EXECUTION)
  grossPaise            Int          @map("gross_paise")
  tdsPaise              Int?         @map("tds_paise")
  netPaise              Int?         @map("net_paise")
  tdsRateBps            Int?         @map("tds_rate_bps")
  financialYear         String?      @map("financial_year")
  fyCumulativeBeforePaise BigInt?    @map("fy_cumulative_before_paise")
  liabilityNote         String?      @map("liability_note")
  razorpayxPayoutId     String?      @unique @map("razorpayx_payout_id")
  payoutMode            String?      @map("payout_mode")      // IMPS | NEFT | UPI
  utr                   String?
  failureReason         String?      @map("failure_reason")
  eligibleAt            DateTime     @map("eligible_at")      // approval / release time (SLA 24h)
  executedById          String?      @map("executed_by_id") @db.Uuid
  executedAt            DateTime?    @map("executed_at")
  processedAt           DateTime?    @map("processed_at")
  createdAt             DateTime     @default(now()) @map("created_at")
  updatedAt             DateTime     @updatedAt @map("updated_at")

  // One initial payout per project_doer is enforced by a PARTIAL unique index in raw SQL (§6.4),
  // because a composite @@unique with nullable retryOfId would not block duplicates (NULLs are distinct).
  @@index([status, eligibleAt])
  @@index([doerId, createdAt])
  @@map("payouts")
}

model TdsCertificate {
  id             String   @id @default(uuid()) @db.Uuid
  doerId         String   @map("doer_id") @db.Uuid
  financialYear  String   @map("financial_year")
  quarter        Int                               // 1..4
  storageKey     String   @map("storage_key")
  uploadedById   String   @map("uploaded_by_id") @db.Uuid
  createdAt      DateTime @default(now()) @map("created_at")

  @@unique([doerId, financialYear, quarter])
  @@map("tds_certificates")
}

/// Transactional outbox: written in the same DB tx as the state change.
model OutboxEvent {
  id            String       @id @default(uuid()) @db.Uuid
  eventType     String       @map("event_type")
  aggregateId   String       @map("aggregate_id")
  payload       Json                                // IDs + non-sensitive facts only
  status        OutboxStatus @default(PENDING)
  attempts      Int          @default(0)
  availableAt   DateTime     @default(now()) @map("available_at")
  dispatchedAt  DateTime?    @map("dispatched_at")
  createdAt     DateTime     @default(now()) @map("created_at")

  @@index([status, availableAt])
  @@map("outbox_events")
}
```

### 6.3 Changes to existing models

| Model | Change | Reason |
|---|---|---|
| `Project` (new or existing) | add `quoteVersion Int @default(0)`; ensure §17.4 money fields exist; add `@@index([status])` | binds orders to a specific quote |
| `ClientProfile` | add `billingState String?` (GST state code), `billingAddress Json?`; **rename** `escrowInvoiceNotify` → `paymentInvoiceNotify` (BR-034, **Q23**) | place of supply; banned word |
| `DoerProfile` | keep `balanceAvailableInr`, `balancePendingInr` as cached values (paise); **deprecate** `fyPaidTotalInr` in favour of `doer_fy_totals` (handles FY rollover) | correctness at 1 April |
| `User` | relations to new tables as needed | |
| `PaymentMethod` (users module) | **remove** model + endpoints (**Q21**) | PRD: card data never on our infra; Razorpay Checkout handles saved cards |

### 6.4 Raw SQL to append to the migration (Prisma cannot express these)

```sql
-- Append-only guard
CREATE OR REPLACE FUNCTION forbid_update_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER transactions_append_only   BEFORE UPDATE OR DELETE ON transactions    FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER credits_ledger_append_only BEFORE UPDATE OR DELETE ON credits_ledger  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER audit_logs_append_only     BEFORE UPDATE OR DELETE ON audit_logs      FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();

-- Invoices: only pdf_storage_key may change, once, from NULL
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'invoices are immutable'; END IF;
  IF (to_jsonb(NEW) - 'pdf_storage_key') IS DISTINCT FROM (to_jsonb(OLD) - 'pdf_storage_key')
     OR OLD.pdf_storage_key IS NOT NULL THEN
    RAISE EXCEPTION 'invoices are immutable';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER invoices_immutable BEFORE UPDATE OR DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_guard();

-- Payouts: amounts frozen once executed; never deleted
CREATE OR REPLACE FUNCTION payouts_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payouts cannot be deleted'; END IF;
  IF OLD.status <> 'AWAITING_EXECUTION' AND (
       NEW.gross_paise IS DISTINCT FROM OLD.gross_paise OR
       NEW.tds_paise   IS DISTINCT FROM OLD.tds_paise   OR
       NEW.net_paise   IS DISTINCT FROM OLD.net_paise   OR
       NEW.doer_id     IS DISTINCT FROM OLD.doer_id) THEN
    RAISE EXCEPTION 'payout amounts are immutable after execution';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER payouts_immutable BEFORE UPDATE OR DELETE ON payouts FOR EACH ROW EXECUTE FUNCTION payouts_guard();

-- Partial unique indexes (NULLs are distinct in normal unique constraints)
CREATE UNIQUE INDEX payouts_one_initial_per_project_doer ON payouts (project_doer_id, kind)
  WHERE retry_of_id IS NULL AND project_doer_id IS NOT NULL;
CREATE UNIQUE INDEX payment_orders_one_live_per_project ON payment_orders (project_id)
  WHERE status IN ('CREATED', 'ATTEMPTED');

-- Sanity checks
ALTER TABLE transactions   ADD CONSTRAINT transactions_amount_chk   CHECK (amount_minor >= 0 AND amount_minor <= 2000000000);
ALTER TABLE payment_orders ADD CONSTRAINT payment_orders_amount_chk CHECK (payable_minor > 0 AND credits_applied_minor >= 0 AND payable_minor + credits_applied_minor = quote_amount_minor);
ALTER TABLE payouts        ADD CONSTRAINT payouts_amount_chk        CHECK (gross_paise > 0 AND (net_paise IS NULL OR net_paise = gross_paise - tds_paise) AND (tds_paise IS NULL OR tds_paise >= 0));
ALTER TABLE refunds        ADD CONSTRAINT refunds_amount_chk        CHECK (amount_minor > 0);
ALTER TABLE client_profiles ADD CONSTRAINT client_credit_nonneg_chk CHECK (credit_balance_inr >= 0);
ALTER TABLE doer_profiles  ADD CONSTRAINT doer_balances_nonneg_chk  CHECK (balance_available_inr >= 0 AND balance_pending_inr >= 0);
```

> Note `audit_logs.actor_id` currently has `ON DELETE SET NULL`, which performs an UPDATE and would be blocked by the append-only trigger when a user row is hard-deleted. Users are soft-deleted per PRD §9.5, so this is acceptable; if hard deletes are ever introduced, change the FK to `ON DELETE NO ACTION` and anonymise the user instead. Raise with the auth owner.

### 6.5 Entity relationship (overview)

```mermaid
erDiagram
  PROJECT ||--o{ PAYMENT_ORDER : "checkout attempts"
  PAYMENT_ORDER ||--o{ PAYMENT : "razorpay payments"
  PAYMENT ||--o{ REFUND : refunds
  PAYMENT ||--o{ DISPUTE : chargebacks
  PROJECT ||--o{ INVOICE : "tax invoice + credit notes"
  PROJECT ||--o{ PROJECT_DOER : doers
  PROJECT_DOER ||--o{ PAYOUT : "payout (+ retries)"
  PROJECT ||--o| RESERVE_ENTRY : "10% margin"
  USER ||--o{ CREDIT_LEDGER_ENTRY : credits
  USER ||--o| DOER_PAYOUT_ACCOUNT : "RazorpayX fund account"
  USER ||--o{ DOER_FY_TOTAL : "TDS basis"
  USER ||--o{ REFERRAL : referrer
  LEDGER_TRANSACTION }o--|| PROJECT : "money trail"
```

---

## 7. End-to-end flows

### 7.1 Money in (golden path, PRD §6.1 steps 10–12)

```mermaid
sequenceDiagram
  autonumber
  participant C as Client (AssignX)
  participant API as Payments API
  participant DB as Postgres
  participant RZ as Razorpay
  participant WH as Webhook endpoint
  participant N as Notifications/Chat/Projects

  C->>API: GET /projects/:id/payment-summary
  API->>DB: load project (owner check), quote, credits balance
  API-->>C: quote, maxCredits, payable, expiry
  C->>API: POST /projects/:id/payment-intent {applyCredits} + Idempotency-Key
  API->>DB: tx: validate state, supersede old order, HOLD credits, insert PaymentOrder(pending rzp id)
  API->>RZ: POST /v1/orders {amount: payable, currency, receipt, notes}
  API->>DB: store razorpayOrderId
  API-->>C: {razorpayOrderId, keyId, amount, currency}
  C->>RZ: Razorpay Checkout (card/UPI/...) incl. 3DS
  RZ-->>C: handler(order_id, payment_id, signature)
  C->>API: POST /projects/:id/payment-confirmation (client-reported)
  API->>API: verify checkout signature; LOG ONLY, no status change
  API-->>C: {state: "CONFIRMING"}
  RZ->>WH: payment.captured (X-Razorpay-Signature, X-Razorpay-Event-Id)
  WH->>WH: HMAC verify on raw body, dedupe event id
  WH->>DB: tx: lock project, validate amount/currency/order, mark PAID, project IN_PROGRESS, ledger, invoice no., audit, outbox
  WH-->>RZ: 200
  DB-->>N: outbox dispatcher: payment.confirmed, invoice.issued
  C->>API: GET /projects/:id/payment-status (poll ≤120s)
  API-->>C: {state: "PAID"}
```

### 7.2 Money out (PRD §6.1 steps 23–26)

```mermaid
sequenceDiagram
  autonumber
  participant P as Projects
  participant E as Earnings service
  participant Q as QQD (Portal)
  participant API as Payouts API
  participant DB as Postgres
  participant X as RazorpayX
  participant WH as Webhook endpoint

  P->>E: project.delivered
  E->>DB: doer.balancePending += payoutAmount (per accepted doer)
  P->>E: project.approved (or supervisor silent release after 14d)
  E->>DB: pending -> available; create Payout(AWAITING_EXECUTION, eligibleAt=now)
  Q->>API: GET /portal/queues/disbursement
  Q->>API: POST /portal/payouts/:id/execute (+ step-up 2FA, see Q13)
  API->>DB: tx: lock doer_fy_totals, compute TDS, set PROCESSING, ledger (DOER_PAYOUT, TDS_WITHHELD), balances, audit
  API->>X: POST /v1/payouts (X-Payout-Idempotency: payout.id, amount=net)
  API->>DB: store razorpayxPayoutId
  X->>WH: payout.processed (signed)
  WH->>DB: status PROCESSED, utr, outbox payout.sent
  Note over DB: when all project payouts PROCESSED -> finalise margin, create reserve (10% of margin, 90 days)
```

### 7.3 Refund (PRD §6.6)

```
Client complaint -> Support ticket
Support:  POST /portal/refunds            (status RECOMMENDED, amount, reason, ticketId)
Supervisor: POST /portal/projects/:id/liability   (not_at_fault | partial | at_fault + reason)
QQD:      POST /portal/refunds/:id/execute  -> Razorpay refund API -> PROCESSING
Razorpay: refund.processed webhook -> PROCESSED, credit note, credits returned, project CANCELLED(refunded) if FULL
QQD:      applies liability to payouts (PAID / partial amount / WITHHELD with reason)
```

### 7.4 State machines

```mermaid
stateDiagram-v2
  [*] --> CREATED
  CREATED --> ATTEMPTED: payment.failed
  ATTEMPTED --> ATTEMPTED: payment.failed
  CREATED --> PAID: payment.captured (applied)
  ATTEMPTED --> PAID: payment.captured (applied)
  CREATED --> SUPERSEDED: new order / quote updated / project cancelled
  ATTEMPTED --> SUPERSEDED
  SUPERSEDED --> UNAPPLIED: payment.captured arrives late
  CREATED --> UNAPPLIED: captured but project already paid/cancelled
  UNAPPLIED --> [*]: auto refund
  PAID --> [*]
```

```mermaid
stateDiagram-v2
  [*] --> AWAITING_EXECUTION: approval / silent release
  AWAITING_EXECUTION --> WITHHELD: liability at_fault
  AWAITING_EXECUTION --> PROCESSING: QQD execute
  PROCESSING --> PROCESSED: payout.processed
  PROCESSING --> FAILED: payout.failed / rejected / definite 4xx
  PROCESSED --> REVERSED: payout.reversed
  FAILED --> [*]: new Payout row (retryOfId) in AWAITING_EXECUTION
  REVERSED --> [*]: new Payout row (retryOfId) in AWAITING_EXECUTION
```

```mermaid
stateDiagram-v2
  [*] --> RECOMMENDED: Support (or system for UNAPPLIED)
  RECOMMENDED --> REJECTED: QQD declines (reason)
  RECOMMENDED --> PROCESSING: QQD executes
  PROCESSING --> PROCESSED: refund.processed
  PROCESSING --> FAILED: refund.failed
  FAILED --> PROCESSING: QQD retries
```

---

## 8. API surface

Global prefix in this codebase is **`/api/v1`** (PRD shows `/api`, see **Q24**). All endpoints use the existing `GlobalExceptionFilter`. Error semantics follow PRD §18.7.

### 8.1 Client (role `CLIENT`, ownership required, non-owned → 404)

| Method | Path | Task | Purpose | Notable errors |
|---|---|---|---|---|
| GET | `/projects/:id/payment-summary` | PAY-07 | Quote amount/currency, expiry, credit balance, max credits applicable, payable with/without credits | 404 |
| POST | `/projects/:id/payment-intent` | PAY-07 | Create (or reuse) Razorpay order. Body `{ applyCredits: boolean, businessGstin?: string }`. Header `Idempotency-Key` (UUID v4) **required** | 404, **409** already paid (AC-10), **422** not awaiting payment / quote expired / quote missing, 429 |
| POST | `/projects/:id/payment-confirmation` | PAY-11 | Client-reported success `{ razorpayOrderId, razorpayPaymentId, razorpaySignature }`. Verifies signature, records, **never changes status** | 400 bad signature (logged + alert), 404 |
| GET | `/projects/:id/payment-status` | PAY-11 | `{ state: AWAITING_PAYMENT \| CONFIRMING \| PAID \| FAILED, paidAt? }` for the 120 s confirming screen | 404 |
| GET | `/projects/:id/invoice` | PAY-13 | Signed URL (≤15 min) to the tax/export invoice PDF | 404 (also when not yet paid) |
| GET | `/projects/:id/credit-notes/:creditNoteId` | PAY-15 | Signed URL to a credit note | 404 |
| GET | `/credits` | PAY-06 | Balance (₹), referral code + link, ledger (earned / redeemed / returned), paginated | |

**Client response allowlist (payment-summary example):**
```json
{
  "projectId": "uuid",
  "status": "AWAITING_PAYMENT",
  "quote": { "amountMinor": 1250000, "currency": "INR", "expiresAt": "2026-11-20T10:00:00Z", "note": "..." },
  "credits": { "balancePaise": 50000, "maxApplicableMinor": 375000, "applicableMinor": 50000 },
  "payableMinor": { "withCredits": 1200000, "withoutCredits": 1250000 }
}
```
Never: `expectedDoerCostInr`, `marginInr`, `quoteAmountInr` (internal FX), `qqdId`, `supervisorId`, payouts.

### 8.2 Doer (role `DOER`, own data only)

| Method | Path | Task | Purpose |
|---|---|---|---|
| GET | `/doer/earnings` | PAY-25 | `{ availablePaise, pendingPaise, lifetimePaidPaise, currentFy: { grossPaise, tdsPaise } }` |
| GET | `/doer/earnings/payouts` | PAY-25 | Paginated payout records with **gross, TDS, net**, status, UTR (masked), project code only (no client info, no client price) |
| GET | `/doer/earnings/statements/:financialYear` | PAY-25 | CSV/PDF earnings statement |
| GET | `/doer/earnings/tds-certificates` | PAY-25 | List + signed URLs |
| GET | `/doer/payout-account` | PAY-17 | Method, masked identifier, status (never full details) |

Copy rule: the word **"Pending"** (not escrow) with a plain explanation of when it clears (PRD §10.7).

### 8.3 Portal

| Method | Path | Roles | Task | Purpose |
|---|---|---|---|---|
| GET | `/portal/queues/disbursement` | QQD, ADMIN | PAY-18 | Payouts `AWAITING_EXECUTION` + `FAILED` (retry queue), oldest first, SLA age |
| GET | `/portal/payouts/:id` | QQD, ADMIN | PAY-20 | Preview: client payment (INR), each doer's agreed payout, **computed TDS & net (dry run)**, margin |
| POST | `/portal/payouts/:id/execute` | QQD, ADMIN | PAY-20 | Execute. Header `Idempotency-Key`. Step-up 2FA (**Q13**) |
| POST | `/portal/payouts/:id/retry` | QQD, ADMIN | PAY-21 | Creates retry payout for FAILED/REVERSED |
| POST | `/portal/payouts/:id/withhold` | QQD, ADMIN | PAY-18 | Mark WITHHELD per liability decision, reason required |
| POST | `/portal/projects/:id/release-payout` | SUPERVISOR (assigned only), QQD | PAY-18 | Silent release: only if `DELIVERED` and `deliveredAt ≤ now − 14d` |
| POST | `/portal/projects/:id/liability` | SUPERVISOR (assigned), QQD | PAY-14 | Per project_doer: `NOT_AT_FAULT \| PARTIAL(amountPaise) \| AT_FAULT` + reason |
| POST | `/portal/refunds` | SUPPORT, QQD | PAY-14 | Recommend refund `{ projectId, ticketId, kind, amountMinor?, reason }` |
| GET | `/portal/refunds` | SUPPORT (read), QQD | PAY-14 | Filter by status |
| POST | `/portal/refunds/:id/execute` | QQD, ADMIN | PAY-14 | Execute. `Idempotency-Key`. Step-up 2FA |
| POST | `/portal/refunds/:id/reject` | QQD, ADMIN | PAY-14 | Reject with reason |
| GET | `/portal/disputes` | QQD, SUPPORT (read) | PAY-16 | Open disputes, respond-by dates, evidence pack link |
| GET | `/portal/ledger?projectId=` | QQD, ADMIN | PAY-26 | Money trail per project |
| POST | `/portal/doers/:id/tds-certificates` | QQD | PAY-25 | Upload quarterly certificate (**Q16**) |

`RolesGuard` lets `FOUNDER` through everywhere (existing behaviour). Keep it; it matches "Founder is root".

### 8.4 AdminX

| Method | Path | Task | Purpose |
|---|---|---|---|
| GET | `/admin/ledger` | PAY-26 | Full ledger, filters (date, type, project, currency) |
| GET | `/admin/exports/:type` | PAY-26 | `ledger`, `tds`, `gst`, `reconciliation` CSV (streamed) |
| GET/PUT | `/admin/config/payments` | PAY-05 | Credit cap, reserve rate/days, TDS rate/threshold, referral amounts, SLAs (validated ranges, audited) |

(P&L `/admin/pnl` is listed in PRD §18.6. It reads from `transactions`; build it in AdminX workstream or as a follow-up, **Q9** defines margin.)

### 8.5 Webhooks (public, signature-verified)

| Method | Path | Task |
|---|---|---|
| POST | `/webhooks/razorpay` | PAY-08 |
| POST | `/webhooks/razorpayx` | PAY-21 |

---

## 9. Webhooks

### 9.1 Ingestion contract (both providers)

1. Endpoint has **no** `JwtAuthGuard`, is excluded from the throttler's per-user limits (but has a global per-IP ceiling), and accepts `application/json` only.
2. Read **raw body bytes** (`NestFactory.create(AppModule, { rawBody: true })` + `RawBodyRequest<Request>`). Never verify against `JSON.stringify(req.body)`.
3. Require headers `X-Razorpay-Signature` and `X-Razorpay-Event-Id` (verify exact names, §19). Missing → **400**.
4. `expected = HMAC_SHA256_hex(rawBody, webhookSecret)`; compare with `crypto.timingSafeEqual` after a length check. Support `current` and `previous` secret during rotation. Mismatch → **400**, increment `webhook_signature_failures` metric, alert above threshold. Do **not** echo anything back.
5. Parse JSON. Check `payload.account_id === RAZORPAY_ACCOUNT_ID` (defence against a leaked secret from another account; verify field, §19).
6. Insert `webhook_events` row with **minimised** payload. Unique violation on `(provider, eventId)` → if `PROCESSED`/`IGNORED` return 200 immediately; if `RECEIVED`/`FAILED` reprocess.
7. Dispatch to handler by `event`. Unknown types → `IGNORED`, 200.
8. Handler runs its own DB transaction and is **idempotent** (unique keys on `razorpayPaymentId`, `(type, providerRef)` on ledger, status-conditional updates).
9. Success → mark `PROCESSED`, return **200**. Handler error → mark `FAILED` (error code only), return **500** so Razorpay retries; alert after N failures (NFR-052).
10. Respond quickly (Razorpay has a short timeout, verify, §19). Handlers must not call external APIs synchronously except where noted; follow-up work goes to the outbox.

### 9.2 Razorpay (money in) events handled

| Event | Handler | Effect |
|---|---|---|
| `payment.authorized` | PAY-10 | If auto-capture is off for some reason: verify amount/currency against order, then call capture API (outside tx) with exact amount. Otherwise record only. |
| `payment.captured` | **PAY-09** | Primary driver. Apply payment to project (see §10.3). |
| `order.paid` | PAY-10 | Consistency check only: if `payment.captured` for this order not yet processed, process the embedded payment through the same idempotent path. |
| `payment.failed` | PAY-10 | Insert/update `Payment` FAILED with error code/reason; order → ATTEMPTED; outbox `payment.failed` (analytics `payment_failed` reason). No status change. |
| `refund.created` | PAY-15 | Link `razorpayRefundId` if not stored yet (API timeout case). |
| `refund.processed` | PAY-15 | Refund PROCESSED; credit note; credits returned; project CANCELLED if FULL; ledger REFUND; outbox `refund.completed`. |
| `refund.failed` | PAY-15 | Refund FAILED with reason; alert QQD; outbox `refund.failed`. |
| `payment.dispute.created` / `.under_review` / `.action_required` | PAY-16 | Upsert Dispute; alert; build evidence pack (brief, chat, delivery, approval, invoice). |
| `payment.dispute.won` / `.lost` / `.closed` | PAY-16 | Final status; on LOST: ledger CHARGEBACK (+ fee), consume reserve. |

### 9.3 RazorpayX (money out) events handled

| Event | Handler | Effect |
|---|---|---|
| `payout.queued` / `payout.pending` / `payout.initiated` | PAY-21 | Record status detail only (still PROCESSING). |
| `payout.processed` | PAY-21 | PROCESSED, `utr`, `processedAt`; increment `projectsPaid`; maybe finalise project margin + reserve (PAY-22); outbox `payout.sent`. |
| `payout.failed` / `payout.rejected` | PAY-21 | FAILED with reason; **reverse** ledger rows, restore `balanceAvailable`, decrement `doer_fy_totals`; appears in retry queue; alert. |
| `payout.reversed` | PAY-21 | REVERSED; same reversal as failed; alert (critical if repeated). |
| `fund_account.validation.completed` / `.failed` | PAY-17 | Payout account ACTIVE / VALIDATION_FAILED (if validation is used, **Q20**). |

### 9.4 Stored payload minimisation

Before storing `payload`, delete: `email`, `contact`, `card` (whole object), `vpa`, `bank_account`, `notes.*` except our own ids, `acquirer_data` except `rrn`/`utr`. Keep: ids, amounts, currency, status, method, error codes, fee, tax, created_at. Implemented as an allowlist projection per event type, **not** a denylist.

---

## 10. Pseudocode for the critical paths

TypeScript-flavoured. `tx` = Prisma interactive transaction. `lockRow` = `SELECT ... FOR UPDATE` via `tx.$queryRaw` (parameterised tagged template only, never `$queryRawUnsafe`).

### 10.1 Credits: maximum applicable (PAY-06)

```ts
// All integers. quoteAmountInrPaise is the INR value of the quote at quote time (FR-CR-003).
function computeCreditsApplication(quoteMinor: number, quoteInrPaise: number, balancePaise: number, capBps: number) {
  const capMinor = Math.floor((quoteMinor * capBps) / 10_000);                 // 30% of quote, floor
  // convert balance (INR paise) -> quote currency minor, at the quote's own implied rate, floor
  const balanceInQuoteMinor = Number((BigInt(balancePaise) * BigInt(quoteMinor)) / BigInt(quoteInrPaise));
  const creditsMinor = Math.min(capMinor, balanceInQuoteMinor);
  // convert back to the exact paise to deduct, ceil so we never deduct less than the value granted
  const creditsPaise = Number((BigInt(creditsMinor) * BigInt(quoteInrPaise) + BigInt(quoteMinor) - 1n) / BigInt(quoteMinor));
  return { creditsMinor, creditsPaise: Math.min(creditsPaise, balancePaise), payableMinor: quoteMinor - creditsMinor };
}
// Use BigInt for the intermediate products to avoid exceeding 2^53.
```

### 10.2 Create payment intent (PAY-07)

```ts
async createPaymentIntent(user, projectId, dto, idempotencyKey) {
  assertUuidV4(idempotencyKey);                                      // 400 otherwise

  // 1. Replay of the same request -> same response
  const prior = await prisma.paymentOrder.findUnique({ where: { clientId_idempotencyKey: { clientId: user.sub, idempotencyKey } } });
  if (prior) {
    assertSameProject(prior, projectId);                             // key reused for another project -> 422
    if (prior.status === 'SUPERSEDED' || prior.razorpayOrderId.startsWith('pending_'))
      throw new ConflictException('This payment attempt is no longer valid, retry with a new Idempotency-Key');
    return toClientOrderResponse(prior);
  }

  // 2. Phase A (DB tx): validate + reserve credits + create local order row with placeholder rzp id
  const local = await prisma.$transaction(async (tx) => {
    const project = await lockProject(tx, projectId);               // FOR UPDATE
    if (!project || project.clientId !== user.sub) throw new NotFoundException();   // 404 not 403
    if (project.paidAt || PAID_STATES.has(project.status)) throw new ConflictException('Project already paid'); // 409
    if (project.status !== 'AWAITING_PAYMENT') throw new UnprocessableEntityException('Project is not awaiting payment');
    if (!project.quoteAmount || !project.quoteAmountInr) throw new UnprocessableEntityException('No quote');
    if (project.quoteExpiresAt && project.quoteExpiresAt <= now()) throw new UnprocessableEntityException('Quote expired');

    // reuse a live order for the same quote version + same credits choice (prevents order spam)
    const live = await tx.paymentOrder.findFirst({ where: { projectId, status: { in: ['CREATED','ATTEMPTED'] } } });
    if (live && live.quoteVersion === project.quoteVersion && (live.creditsAppliedPaise > 0) === dto.applyCredits) return { reuse: live };
    if (live) await supersedeOrder(tx, live, 'NEW_ORDER');          // releases its credit hold (HOLD_RELEASE)

    let credits = { creditsMinor: 0, creditsPaise: 0, payableMinor: project.quoteAmount };
    if (dto.applyCredits) {
      const profile = await lockClientProfile(tx, user.sub);
      credits = computeCreditsApplication(project.quoteAmount, project.quoteAmountInr, profile.creditBalanceInr, cfg.creditCapBps);
    }
    if (credits.payableMinor < minOrderAmount(project.quoteCurrency)) throw new UnprocessableEntityException('Amount below minimum');

    const order = await tx.paymentOrder.create({ data: {
      id: uuid(), projectId, clientId: user.sub, quoteVersion: project.quoteVersion,
      currency: project.quoteCurrency, quoteAmountMinor: project.quoteAmount, quoteAmountInrPaise: project.quoteAmountInr,
      creditsAppliedMinor: credits.creditsMinor, creditsAppliedPaise: credits.creditsPaise, payableMinor: credits.payableMinor,
      razorpayOrderId: `pending_${uuid()}`, receipt: '<= set to id', idempotencyKey,
      businessGstin: dto.businessGstin ? normaliseAndValidateGstin(dto.businessGstin) : null,
    }});
    if (credits.creditsPaise > 0) await credits.hold(tx, user.sub, credits.creditsPaise, order.id); // conditional decrement, ledger HOLD
    await audit(tx, user, 'PAYMENT_ORDER_CREATED', 'PAYMENT_ORDER', order.id, { payableMinor: order.payableMinor, currency: order.currency });
    return { created: order };
  });
  if (local.reuse) return toClientOrderResponse(local.reuse);

  // 3. Phase B (no tx): call Razorpay. Amount/currency come ONLY from our DB row.
  try {
    const rzp = await razorpay.createOrder({
      amount: local.created.payableMinor, currency: local.created.currency, receipt: local.created.id,
      notes: { paymentOrderId: local.created.id },                  // ids only, no PII in notes
    });
    assert(rzp.amount === local.created.payableMinor && rzp.currency === local.created.currency);
    const saved = await prisma.paymentOrder.update({ where: { id: local.created.id }, data: { razorpayOrderId: rzp.id } });
    return toClientOrderResponse(saved);   // { razorpayOrderId, keyId (public), amountMinor, currency, projectCode }
  } catch (e) {
    // Razorpay failed: release hold and supersede, so client can retry with a NEW idempotency key
    await prisma.$transaction(tx => supersedeOrder(tx, local.created, 'GATEWAY_ERROR'));
    throw new ServiceUnavailableException('Payment provider unavailable, please retry');  // generic
  }
}
```

### 10.3 `payment.captured` handler (PAY-09)

```ts
async handlePaymentCaptured(evt) {
  const p = evt.payload.payment.entity;
  const order = await prisma.paymentOrder.findUnique({ where: { razorpayOrderId: p.order_id } });
  if (!order) { alert('CRITICAL', 'CAPTURE_UNKNOWN_ORDER', { paymentId: p.id }); return 'IGNORED'; }

  // Integrity: amount/currency must match what WE asked for. Never trust notes.
  if (p.amount !== order.payableMinor || p.currency !== order.currency) {
    await recordUnapplied(order, p, 'AMOUNT_MISMATCH');           // Payment(applied=false) + auto-refund recommendation
    alert('CRITICAL', 'CAPTURE_AMOUNT_MISMATCH', { orderId: order.id }); return 'PROCESSED';
  }

  const outcome = await prisma.$transaction(async (tx) => {
    const existing = await tx.payment.findUnique({ where: { razorpayPaymentId: p.id } });
    if (existing?.status === 'CAPTURED') return 'DUPLICATE';      // idempotent replay

    const project = await lockProject(tx, order.projectId);
    const payment = await tx.payment.upsert({ where: { razorpayPaymentId: p.id },
      create: mapCapturedPayment(p, order), update: { status: 'CAPTURED', capturedAt: fromUnix(p.created_at) } });

    const canApply = project.status === 'AWAITING_PAYMENT' && !project.paidAt
                  && order.status !== 'SUPERSEDED' && order.quoteVersion === project.quoteVersion;
    if (!canApply) {                                               // double payment / late / stale quote / cancelled
      await tx.paymentOrder.update({ where: { id: order.id }, data: { status: 'UNAPPLIED' } });
      await refunds.createAutoUnappliedRefund(tx, payment, 'PAYMENT_NOT_APPLICABLE');   // full refund, no fee retained
      await outbox(tx, 'ops.alert', { code: 'UNAPPLIED_CAPTURE', projectId: project.id, severity: 'HIGH' });
      return 'UNAPPLIED';
    }

    // credits hold must still be in place (it is, unless order was superseded, which we excluded above)
    const fx = deriveInrEquivalent(p, order);                      // Q10: base_amount or quote rate
    await tx.payment.update({ where: { id: payment.id }, data: { applied: true, inrEquivalentPaise: fx.inrPaise, fxRate: fx.rate, fxRateSource: fx.source,
      gatewayFeePaise: p.fee ?? null, gatewayTaxPaise: p.tax ?? null } });
    await tx.paymentOrder.update({ where: { id: order.id }, data: { status: 'PAID', paidAt: now() } });
    await supersedeOtherLiveOrders(tx, project.id, order.id);       // releases their holds

    const updated = await tx.project.updateMany({                   // status-conditional transition
      where: { id: project.id, status: 'AWAITING_PAYMENT', paidAt: null },
      data: { status: 'IN_PROGRESS', paidAt: now(), razorpayOrderId: order.razorpayOrderId, razorpayPaymentId: p.id,
              creditsAppliedInr: order.creditsAppliedPaise, fxRate: fx.rate } });
    if (updated.count !== 1) throw new Error('CONCURRENT_TRANSITION');   // tx rolls back; webhook retried

    await ledger.post(tx, { type: 'CLIENT_PAYMENT', direction: 'IN', projectId: project.id, userId: project.clientId,
      amountMinor: p.amount, currency: p.currency, inrEquivalentPaise: fx.inrPaise, fxRate: fx.rate, provider: 'RAZORPAY', providerRef: p.id });
    if (order.creditsAppliedPaise > 0) await ledger.post(tx, { type: 'CREDIT_REDEMPTION', direction: 'NONE', ..., providerRef: order.id });
    if (p.fee) await ledger.post(tx, { type: 'GATEWAY_FEE', direction: 'OUT', amountMinor: p.fee, currency: 'INR', ..., providerRef: p.id });

    const invoice = await invoices.issueForPaymentInTx(tx, project, order, payment);   // allocates gapless number (10.4)
    await tx.project.update({ where: { id: project.id }, data: { invoiceNumber: invoice.number } });
    await audit(tx, SYSTEM, 'PAYMENT_CAPTURED', 'PROJECT', project.id, { paymentId: payment.id, amountMinor: p.amount, currency: p.currency });
    await outbox(tx, 'payment.confirmed', { projectId: project.id, invoiceId: invoice.id });
    await outbox(tx, 'invoice.issued', { invoiceId: invoice.id });   // PDF render + email receipt (PAY-13)
    return 'APPLIED';
  }, { isolationLevel: 'ReadCommitted', timeout: 10_000 });        // row locks give us the serialisation we need

  return 'PROCESSED';   // APPLIED, UNAPPLIED and DUPLICATE are all terminal for this event
}
```

### 10.4 Gapless invoice number (PAY-12)

```ts
async allocateNumber(tx, series: 'AX' | 'CN', at: Date) {
  const fy = financialYearOf(at, 'Asia/Kolkata');                  // '2026-27'
  await tx.$executeRaw`INSERT INTO invoice_sequences (id, series, financial_year, last_number, updated_at)
                       VALUES (gen_random_uuid(), ${series}, ${fy}, 0, now())
                       ON CONFLICT (series, financial_year) DO NOTHING`;
  const [row] = await tx.$queryRaw<{ last_number: number }[]>`
      UPDATE invoice_sequences SET last_number = last_number + 1, updated_at = now()
      WHERE series = ${series} AND financial_year = ${fy}
      RETURNING last_number`;                                       // row lock held until tx commits
  const seq = row.last_number;
  return { fy, seq, number: `${series}/${fyShort(fy)}/${String(seq).padStart(6, '0')}` };  // "AX/26-27/000123" = 15 chars
}
// Because allocation happens inside the SAME tx that applies the payment, a rollback returns the number:
// failed/cancelled payments never consume a number (BR-030, AC-26).
```

### 10.5 GST split (PAY-12), pending **Q2/Q3**

```ts
// Default assumption: quote is GST-INCLUSIVE for Indian clients; export invoices are zero-rated under LUT.
function gstBreakdown(totalMinor, isExport, supplierState, placeOfSupply, rateBps = 1800) {
  if (isExport) return { taxable: totalMinor, cgst: 0, sgst: 0, igst: 0 };
  const taxable = roundHalfUp(totalMinor * 10_000 / (10_000 + rateBps));
  const tax = totalMinor - taxable;
  if (placeOfSupply === supplierState) { const cgst = Math.floor(tax / 2); return { taxable, cgst, sgst: tax - cgst, igst: 0 }; }
  return { taxable, cgst: 0, sgst: 0, igst: tax };
}
// Invoice total = quote amount (credits are shown as a payment adjustment line; confirm treatment with CA, Q2).
```

### 10.6 Webhook ingest (PAY-08)

```ts
@Post('webhooks/razorpay') @HttpCode(200)
async razorpay(@Req() req: RawBodyRequest<Request>, @Headers('x-razorpay-signature') sig?: string, @Headers('x-razorpay-event-id') eventId?: string) {
  if (!req.rawBody || !sig || !eventId || req.headers['content-type']?.split(';')[0] !== 'application/json') throw new BadRequestException();
  if (!signatures.verifyWebhook(req.rawBody, sig, cfg.razorpay.webhookSecrets)) { metrics.inc('wh_sig_fail'); throw new BadRequestException(); }
  const body = JSON.parse(req.rawBody.toString('utf8'));
  if (body.account_id !== cfg.razorpay.accountId) throw new BadRequestException();
  return ingest.process('RAZORPAY', eventId, body);   // insert-or-get, dispatch, mark status; throws -> 500 -> provider retry
}

// signatures.verifyWebhook
function verifyWebhook(raw: Buffer, sigHex: string, secrets: string[]): boolean {
  if (!/^[a-f0-9]{64}$/i.test(sigHex)) return false;
  const given = Buffer.from(sigHex, 'hex');
  return secrets.some(s => { const exp = createHmac('sha256', s).update(raw).digest(); return exp.length === given.length && timingSafeEqual(exp, given); });
}
```

### 10.7 Client-reported confirmation (PAY-11)

```ts
async confirm(user, projectId, dto) {
  const order = await prisma.paymentOrder.findUnique({ where: { razorpayOrderId: dto.razorpayOrderId } });
  if (!order || order.projectId !== projectId || order.clientId !== user.sub) throw new NotFoundException();
  const ok = signatures.verifyCheckout(order.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature, cfg.razorpay.keySecret);
  // HMAC_SHA256(order_id + "|" + payment_id, key_secret)
  if (!ok) { alert('HIGH', 'FORGED_CLIENT_CONFIRMATION', { orderId: order.id }); throw new BadRequestException('Invalid payment confirmation'); }
  await prisma.paymentOrder.updateMany({ where: { id: order.id, clientReportedAt: null },
    data: { clientReportedAt: now(), clientReportedPaymentId: dto.razorpayPaymentId } });
  // NO status change (BR-006). Scheduler (PAY-27) alerts if no captured webhook within 120 s of clientReportedAt.
  return { state: order.status === 'PAID' ? 'PAID' : 'CONFIRMING' };
}
```

### 10.8 Refund execution (PAY-14)

```ts
async executeRefund(qqd, refundId, idemKey) {
  // Phase A: validate + mark PROCESSING. Returns { refund: r, payment } for phase B.
  const { refund: r, payment } = await prisma.$transaction(async (tx) => {
    const refund = await lockRefund(tx, refundId);
    if (!refund) throw new NotFoundException();
    if (refund.status === 'PROCESSING' || refund.status === 'PROCESSED')
      return { refund, payment: await tx.payment.findUniqueOrThrow({ where: { id: refund.paymentId } }) };   // idempotent
    if (refund.status !== 'RECOMMENDED' && refund.status !== 'FAILED') throw new UnprocessableEntityException();
    const project = await lockProject(tx, refund.projectId);
    if (project.approvedAt && !refund.isAutoUnapplied) throw new UnprocessableEntityException('Refund window closed at approval'); // §14.6
    const payment = await lockPayment(tx, refund.paymentId);
    const refundable = payment.amountMinor - payment.amountRefundedMinor;
    if (refund.amountMinor > refundable) throw new UnprocessableEntityException('Exceeds refundable amount');
    await tx.refund.update({ where: { id: refund.id }, data: { status: 'PROCESSING', decidedById: qqd.sub, decidedAt: now() } });
    await tx.payment.update({ where: { id: payment.id }, data: { amountRefundedMinor: { increment: refund.amountMinor } } }); // reserve amount
    await audit(tx, qqd, 'REFUND_EXECUTED', 'REFUND', refund.id, { amountMinor: refund.amountMinor, currency: refund.currency });
    return { refund, payment };
  });
  if (r.razorpayRefundId) return toPortalRefund(r);

  // Phase B: provider call, idempotent by receipt = refund.id (and idempotency header if supported, §19)
  try {
    const existing = await razorpay.findRefundByReceipt(payment.razorpayPaymentId, r.id);  // timeout-retry safety
    const rf = existing ?? await razorpay.refund(payment.razorpayPaymentId, { amount: r.amountMinor, receipt: r.id, speed: 'normal', notes: { refundId: r.id } });
    await prisma.refund.update({ where: { id: r.id }, data: { razorpayRefundId: rf.id } });
  } catch (e) {
    if (isDefinite4xx(e)) await prisma.$transaction(tx => markRefundFailedAndRollbackReservation(tx, r, e.code));
    else { /* unknown outcome: leave PROCESSING; reconciliation job (PAY-27) resolves via receipt lookup */ }
    throw toSafeHttpError(e);
  }
  return toPortalRefund(await prisma.refund.findUniqueOrThrow({ where: { id: r.id } }));
}
// refund.processed webhook (PAY-15): status PROCESSED, ledger REFUND (OUT), credit note via allocateNumber('CN'),
// credits REFUND_RETURN (full: all; partial: proportional, Q7), project -> CANCELLED(REFUNDED) if FULL, outbox refund.completed.
```

Default refund amounts (Support pre-fills, QQD can adjust within refundable):
- After payment, before doer assigned → `FULL` minus actual `gateway fee + tax on fee` of that payment (PRD §9.3, §14.6), **Q8**.
- Auto-unapplied (double payment, stale order) → full amount, **no fee retained**.
- After approval → **blocked** (PRD §14.6).

### 10.9 TDS (PAY-19)

```ts
// Called inside the payout-execution tx. Row lock serialises concurrent payouts for the same doer.
async computeTds(tx, doerId: string, grossPaise: number, at: Date) {
  const fy = financialYearOf(at, 'Asia/Kolkata');
  await tx.$executeRaw`INSERT INTO doer_fy_totals (id, doer_id, financial_year, gross_paid_paise, tds_deducted_paise, updated_at)
                       VALUES (gen_random_uuid(), ${doerId}::uuid, ${fy}, 0, 0, now()) ON CONFLICT (doer_id, financial_year) DO NOTHING`;
  const [t] = await tx.$queryRaw<{ gross: bigint; tds: bigint }[]>`
      SELECT gross_paid_paise AS gross, tds_deducted_paise AS tds FROM doer_fy_totals
      WHERE doer_id = ${doerId}::uuid AND financial_year = ${fy} FOR UPDATE`;
  const { rateBps, thresholdPaise, roundToRupee } = await cfg.tds();           // Q4: section, rate, threshold
  const cumulativeAfter = t.gross + BigInt(grossPaise);
  let tds = 0n;
  if (cumulativeAfter > BigInt(thresholdPaise)) {
    let liability = (cumulativeAfter * BigInt(rateBps)) / 10_000n;             // on FULL cumulative amount (BR-025)
    if (roundToRupee) liability = roundHalfUpTo(liability, 100n);              // s.288B rounding (confirm, Q4)
    tds = liability - t.tds;                                                   // catch-up on crossing threshold
    if (tds < 0n) tds = 0n;
    if (tds > BigInt(grossPaise)) tds = BigInt(grossPaise);                    // never negative net; remainder carried to next payout (Q4)
  }
  await tx.$executeRaw`UPDATE doer_fy_totals SET gross_paid_paise = gross_paid_paise + ${grossPaise},
                       tds_deducted_paise = tds_deducted_paise + ${tds}, updated_at = now()
                       WHERE doer_id = ${doerId}::uuid AND financial_year = ${fy}`;
  return { fy, tdsPaise: Number(tds), netPaise: grossPaise - Number(tds), rateBps, cumulativeBeforePaise: t.gross };
}
// On payout FAILED/REVERSED: subtract the same gross and tds from that FY row (in the reversal tx).
```

### 10.10 Payout execution (PAY-20)

```ts
async executePayout(qqd, payoutId, idemKey) {
  const p = await prisma.$transaction(async (tx) => {
    const payout = await lockPayout(tx, payoutId);
    if (!payout) throw new NotFoundException();
    if (payout.status === 'PROCESSING' || payout.status === 'PROCESSED') return payout;      // idempotent
    if (payout.status !== 'AWAITING_EXECUTION') throw new UnprocessableEntityException();
    const doer = await lockDoerProfile(tx, payout.doerId);
    if (!doer.panHash || doer.verificationStatus !== 'VERIFIED') throw new UnprocessableEntityException('PAN not on file'); // FR-PO-003
    const account = await tx.doerPayoutAccount.findUnique({ where: { doerId: payout.doerId } });
    if (!account || account.status !== 'ACTIVE' || !account.razorpayxFundAccountId) throw new UnprocessableEntityException('No active payout account');
    if (payout.kind === 'PROJECT') await assertProjectReleased(tx, payout);  // approvedAt OR payoutReleasedAt set (BR-007, AC-15)
    if (doer.balanceAvailableInr < payout.grossPaise) throw new ConflictException('Balance mismatch'); // + alert

    const t = await tds.computeTds(tx, payout.doerId, payout.grossPaise, now());
    await tx.payout.update({ where: { id: payout.id }, data: { status: 'PROCESSING', tdsPaise: t.tdsPaise, netPaise: t.netPaise,
      tdsRateBps: t.rateBps, financialYear: t.fy, fyCumulativeBeforePaise: t.cumulativeBeforePaise, executedById: qqd.sub, executedAt: now(),
      payoutMode: account.method === 'UPI' ? 'UPI' : 'IMPS' } });
    await tx.doerProfile.update({ where: { userId: payout.doerId }, data: { balanceAvailableInr: { decrement: payout.grossPaise } } });
    await ledger.post(tx, { type: 'DOER_PAYOUT', direction: 'OUT', userId: payout.doerId, projectId: payout.projectId, amountMinor: t.netPaise, currency: 'INR', inrEquivalentPaise: t.netPaise, provider: 'RAZORPAYX', providerRef: `payout:${payout.id}` });
    if (t.tdsPaise > 0) await ledger.post(tx, { type: 'TDS_WITHHELD', direction: 'NONE', amountMinor: t.tdsPaise, ..., providerRef: `tds:${payout.id}` });
    await audit(tx, qqd, 'PAYOUT_EXECUTED', 'PAYOUT', payout.id, { grossPaise: payout.grossPaise, tdsPaise: t.tdsPaise, netPaise: t.netPaise, doerId: payout.doerId });
    return { ...payout, ...t, fundAccountId: account.razorpayxFundAccountId };
  });
  if (p.razorpayxPayoutId) return toPortalPayout(p);

  try {
    const rx = await razorpayx.createPayout({
      account_number: cfg.razorpayx.accountNumber, fund_account_id: p.fundAccountId, amount: p.netPaise, currency: 'INR',
      mode: p.payoutMode, purpose: 'payout', queue_if_low_balance: true, reference_id: p.id, narration: 'Dolancer payout',
    }, { idempotencyKey: p.id });                                   // X-Payout-Idempotency (verify, §19)
    await prisma.payout.update({ where: { id: p.id }, data: { razorpayxPayoutId: rx.id } });
  } catch (e) {
    if (isDefinite4xx(e)) await prisma.$transaction(tx => failAndReversePayout(tx, p.id, e.code));  // ledger REVERSAL, balances, FY totals
    // unknown outcome -> stays PROCESSING; reconciliation looks up by reference_id; retry with SAME idempotency key is safe
    throw toSafeHttpError(e);
  }
  return toPortalPayout(await prisma.payout.findUniqueOrThrow({ where: { id: p.id } }));
}
```

### 10.11 Earnings accrual & silent release (PAY-18)

```ts
onProjectDelivered(projectId)      -> for each accepted project_doer (status ACCEPTED|COMPLETED, not yet accrued):
                                        doer.balancePendingInr += payoutAmountInr   (idempotent via accrual marker / ledger memo)
onProjectApproved(projectId)       -> in one tx: for each doer: pending -= amount, available += amount,
                                        create Payout(PROJECT, AWAITING_EXECUTION, eligibleAt=now)  [partial unique index blocks duplicates]
                                      outbox 'payout.queued' (QQD disbursement queue, SLA 24h)
releasePayout(supervisor, projectId) -> assert assigned supervisor (else 404), status DELIVERED,
                                        deliveredAt <= now - cfg.silentReleaseDays; set project.payoutReleasedAt; same as onProjectApproved
                                        BUT project status is NOT changed (client side stays unapproved, PRD §10.7)
applyLiability(actor, projectId, decisions[]) -> NOT_AT_FAULT: payout unchanged
                                        PARTIAL(amount): amount < original; difference removed from available, ledger memo
                                        AT_FAULT: payout -> WITHHELD, reason required, outbox notify doer with right of reply
```

### 10.12 Reserve (PAY-22)

```ts
// When every PROJECT payout of a project is PROCESSED (or WITHHELD):
margin = project.inrRevenueExGstPaise - sum(gross doer payouts) - creditsRedeemedPaise - gatewayFeesPaise   // Q9 confirms formula
project.marginInr = margin
if (margin > 0) ReserveEntry { amountPaise: floor(margin * cfg.reserveRateBps / 10_000), releaseAt: approvedAt + 90d } + ledger RESERVE_HOLD
daily job: entries HELD with releaseAt <= now and no open dispute -> RELEASED + ledger RESERVE_RELEASE
dispute LOST: consume entry (CONSUMED, ledger RESERVE_CONSUMED) + ledger CHARGEBACK/CHARGEBACK_FEE
```

---

## 11. Edge cases & how each is handled

| # | Scenario | Handling | Task |
|---|---|---|---|
| E1 | Client double-clicks Pay | Same `Idempotency-Key` → same order returned | PAY-07 |
| E2 | Client opens two tabs, two orders | Second intent supersedes first (hold released). If **both** get captured, first applied wins; the second is `UNAPPLIED` → automatic full refund + alert | PAY-07/09 |
| E3 | Pay on already-paid project | 409 at intent (AC-10). Late capture → E2 path | PAY-07/09 |
| E4 | Forged browser success | Signature check fails → 400 + alert; even valid signature never changes status | PAY-11 |
| E5 | Webhook delivered twice / out of order | `(provider,eventId)` unique + `razorpayPaymentId` unique + status-conditional updates. `order.paid` before `payment.captured` → processes same path once | PAY-08/09/10 |
| E6 | Webhook never arrives | Client shows "confirming" ≤120 s; scheduler alerts if `clientReportedAt` + 120 s and order not PAID; ops replays webhook from Razorpay dashboard (or API reconciliation, **Q5**) | PAY-27 |
| E7 | Quote updated while order live | `project.quote_updated` supersedes order. Late capture of stale order → `UNAPPLIED` → refund (**Q6**) | PAY-07/09 |
| E8 | Quote expired while checkout open | Intent blocked after expiry. A capture arriving while project still `AWAITING_PAYMENT` is **accepted** (client started within validity); if already auto-cancelled → `UNAPPLIED` refund | PAY-09 |
| E9 | Credits spent in parallel | Conditional decrement `WHERE credit_balance_inr >= x` inside tx; 0 rows → recompute | PAY-06 |
| E10 | Capture amount ≠ order amount | Never applied; alert CRITICAL; full refund | PAY-09 |
| E11 | Razorpay order API times out | Local order superseded, hold released, 503 to client; new key retry | PAY-07 |
| E12 | Invoice PDF generation fails | Invoice row/number already committed with payment; PDF job retried from outbox; download returns 404 until ready (or "generating" state) | PAY-13 |
| E13 | Refund API timeout | Stays PROCESSING; reconciliation finds refund by `receipt` | PAY-14/27 |
| E14 | Partial refund then full | `amountRefundedMinor` tracking caps total at captured amount | PAY-14 |
| E15 | Refund after approval | Blocked 422 (PRD §14.6); only chargeback path remains | PAY-14 |
| E16 | Payout API timeout | Stays PROCESSING; retry with same idempotency key; lookup by `reference_id` | PAY-20/27 |
| E17 | Payout fails / reversed | Ledger REVERSAL rows, balance + FY totals restored, retry queue | PAY-21 |
| E18 | TDS threshold crossed mid-year | Liability on full cumulative minus already deducted; capped at gross; remainder next payout | PAY-19 |
| E19 | Payout across 31 March | FY computed at **execution time** in IST; reversal touches the FY it was booked in | PAY-19 |
| E20 | Two QQDs execute same payout | Row lock + status check → second call returns current state (no double pay) | PAY-20 |
| E21 | Doer removed with balance | Settlement payout of available + pending-cleared balances, still TDS-treated (BR-037) | PAY-24 |
| E22 | Doer suspended | Payouts still executed (PRD §12.3) | PAY-20 |
| E23 | Chargeback after reserve released | Loss booked against margin; alert; reserve rate review data | PAY-16 |
| E24 | Multi-doer project | One payout per project_doer, separate TDS each; margin finalised when all done | PAY-18/22 |
| E25 | Webhook signed with old secret during rotation | Both secrets accepted until rotation window ends | PAY-08 |
| E26 | Live keys in non-prod / test keys in prod | Boot fails (env validation) | PAY-01 |

---

## 12. Security requirements

> No document or codebase can honestly be guaranteed "100% secure". What this spec guarantees is that **every known risk class for this flow has a named control, an owner task, and a test**. Before switching to live keys, get an independent review/pentest of the payments surface (§17, S7).

### 12.1 Prerequisites in existing code (PAY-00, blocking)

These existing issues would let an attacker reach money endpoints, so they **must** be fixed before any payments endpoint ships:

| # | Issue | Location | Required fix |
|---|---|---|---|
| P1 | Self-registration with any role (QQD/ADMIN/FOUNDER) | `src/modules/auth/auth.service.ts:40`, `RegisterDto.role` | Public signup may only create `CLIENT` (AssignX) or `DOER` (Dolancer). Internal roles only via AdminX appointment (FR-AX-003). Remove `role` from public DTO or restrict with `@IsIn([CLIENT, DOER])`. |
| P2 | TOTP accepts `123456` always | `src/common/utils/totp.util.ts:79` | Delete the bypass. |
| P3 | `/auth/2fa/validate` needs only email + code (no password, `tempToken` unused) | `auth.service.ts` `login` / `validate2FA` | Store hashed short-lived `tempToken` bound to user; require it; single use; 5 min TTL; attempt limit. |
| P4 | Social login trusts body `email`, idToken unverified | `auth.service.ts:206` | Verify idToken with provider; take email from verified claims only; or disable endpoint until implemented. |
| P5 | Refresh tokens stored in plaintext | `auth.service.ts:553,586,694` | Store SHA-256 of token; look up by hash. |
| P6 | Hardcoded JWT secret fallback | `auth.module.ts`, `jwt-auth.guard.ts`, `auth.service.ts` | Require `JWT_SECRET` (≥32 bytes) via env validation; no default. |
| P7 | `payoutDetailsEncrypted` returned by `GET /users/me` | `src/modules/users/users.service.ts:34` | Response mapper/allowlist. |
| P8 | No rate limiting | global | `@nestjs/throttler` (PAY-01). |

### 12.2 Controls by threat

| Threat | Control | Task / Test |
|---|---|---|
| Price tampering | Amount, currency, credits computed server-side from DB; client sends only `applyCredits` boolean; order amount asserted against Razorpay response and against captured amount | PAY-07/09, T-SEC-01 |
| Forged payment success | Status only on verified webhook; checkout signature checked but non-authoritative | PAY-09/11, AC-09 |
| Webhook forgery / replay | HMAC on raw body, timing-safe compare, `account_id` check, event-id dedupe, idempotent handlers | PAY-08, T-SEC-02/03 |
| IDOR / enumeration | Ownership in every query (`where: { id, clientId }`), 404 for not-owned, UUIDs only | all, T-SEC-04 |
| Privilege escalation | `RolesGuard` + `@Roles` on every portal route **and** service-level `assertRole()` for execute endpoints (defence in depth); PAY-00 P1 | PAY-14/20, AC-16, T-SEC-05 |
| Insider fraud (QQD) | Every execution audited with before/after; step-up 2FA on execute (**Q13**); optional maker-checker above threshold (**Q13**); payout destination only from verified fund account, never from request body | PAY-20, T-SEC-06 |
| Double spend / races | Row locks (`FOR UPDATE`), conditional updates, unique constraints, idempotency keys, DB CHECKs | PAY-03/06/09/20, T-CON-01…03 |
| Data leakage (internal fields) | Explicit mappers per audience; automated test asserts absence of INTERNAL fields in every client/doer response (AC-02, NFR-023) | PAY-28 |
| Sensitive data at rest | Payout details AES-256-GCM with key id (rotation), masked display only, bank identifier as HMAC for blacklist; PAN never handled by Payments | PAY-17 |
| Secrets exposure | Env-only, validated at boot, never logged; Pino/Nest logger redaction for `authorization`, `x-razorpay-signature`, `*secret*`, `*key*`; key id is the only public value | PAY-01 |
| PII in logs/webhook store | Allowlist projection of webhook payloads; no email/contact/card/vpa | PAY-08 |
| Card data (PCI) | Razorpay Checkout only; no card fields ever reach our API; remove `payment_methods` feature (**Q21**) | PAY-00/Q21 |
| SQL injection | Prisma query builder or `$queryRaw` tagged templates only; ESLint rule banning `$queryRawUnsafe`/`$executeRawUnsafe` | PAY-01 |
| DoS / abuse | Throttler: intent 10/min/user, confirmation 20/min/user, webhooks per-IP ceiling, body size limit 100 kb on webhooks | PAY-01 |
| Tampered ledger | DB triggers (append-only/immutable), reversal-only corrections, nightly reconciliation vs Razorpay settlements | PAY-03/27 |
| Error detail leakage | Existing `GlobalExceptionFilter`; gateway errors mapped to generic messages; provider error codes only in logs | all |
| Environment mix-ups | Boot fails if `rzp_live_` key and `NODE_ENV !== 'production'`, or `rzp_test_` key in production | PAY-01 |
| Concurrent scheduler instances | `pg_try_advisory_lock` per job | PAY-27 |

### 12.3 Response allowlists (serializers)

| Audience | Allowed money fields |
|---|---|
| Client | quote amount + currency, credits applied (own currency), payable, paid amount, invoice/credit-note numbers + download URLs, refund amount + status, own credit ledger |
| Doer | own payout gross/TDS/net, own balances, project **code** + discipline, own TDS certificates. **Never** client price, quote, margin, client identity, other doers' payouts |
| Support | refund recommendation fields, payment status/amount for the ticket's project. **No** margin, no doer payout amounts (PRD §4.2: Support has no money visibility beyond what's needed) |
| QQD/Admin | everything except decrypted payout details (only masked) |

---

## 13. Configuration & secrets

### 13.1 Environment variables (add to `.env.example` with placeholder values; validate in `src/config/env.validation.ts`)

| Variable | Required | Validation |
|---|---|---|
| `RAZORPAY_KEY_ID` | yes | `^rzp_(test|live)_[A-Za-z0-9]+$`; env/mode consistency (E26) |
| `RAZORPAY_KEY_SECRET` | yes | non-empty, never logged |
| `RAZORPAY_WEBHOOK_SECRET` | yes | ≥ 32 chars |
| `RAZORPAY_WEBHOOK_SECRET_PREVIOUS` | no | rotation window |
| `RAZORPAY_ACCOUNT_ID` | yes | `^acc_` |
| `RAZORPAYX_KEY_ID` / `RAZORPAYX_KEY_SECRET` | yes (from PAY-17) | as above |
| `RAZORPAYX_ACCOUNT_NUMBER` | yes (from PAY-17) | digits |
| `RAZORPAYX_WEBHOOK_SECRET` | yes (from PAY-21) | ≥ 32 chars |
| `PAYMENTS_ENCRYPTION_KEY` | yes | base64, decodes to 32 bytes |
| `PAYMENTS_ENCRYPTION_KEY_ID` | yes | short id for rotation |
| `PAYMENTS_HMAC_PEPPER` | yes | base64 ≥ 32 bytes (bank identifier hashing) |
| `COMPANY_LEGAL_NAME`, `COMPANY_GSTIN`, `COMPANY_STATE_CODE`, `COMPANY_ADDRESS`, `COMPANY_LUT_NUMBER`, `INVOICE_SAC_CODE` | yes (from PAY-12) | GSTIN regex, 2-digit state code |
| `INVOICE_STORAGE_*` | yes (from PAY-13) | provider-specific (**Q15**) |
| `JWT_SECRET` | yes (PAY-00) | ≥ 32 bytes, no default |

### 13.2 Business configuration (DB `config` table, editable in AdminX, audited; PRD FR-AX-005)

| Key | Default | Allowed range |
|---|---|---|
| `credits.capBps` | 3000 | 0–3000 (PRD fixes 30% as max) |
| `credits.clientReferralRewardPaise` | **Q17** | 0–100000 |
| `referral.doerBonusPaise` | 15000 | 10000–20000 (PRD §10.9) |
| `reserve.rateBps` | 1000 | 0–5000 |
| `reserve.holdDays` | 90 | 30–180 |
| `tds.rateBps` | 1000 | **Q4** |
| `tds.thresholdPaise` | **Q4** (5000000 = ₹50,000 assumed) | |
| `tds.roundToRupee` | true | |
| `payout.silentReleaseDays` | 14 | 7–30 |
| `payout.slaHours` | 24 | |
| `payments.confirmingTimeoutSeconds` | 120 | |
| `gst.rateBps` | 1800 | |

---

## 14. Scheduled jobs (PAY-27)

All jobs: `@nestjs/schedule`, guarded by `pg_try_advisory_lock(<job hash>)`, idempotent, metrics + alert on failure.

| Job | Every | Does |
|---|---|---|
| Outbox dispatcher | 5 s | Publish `PENDING` outbox events to in-process handlers (Notifications/Chat/Projects); exponential backoff; `FAILED` after N → alert |
| Missing-webhook watchdog | 1 min | Orders with `clientReportedAt < now-120s` and not PAID → alert HIGH (PRD §14.3 rule) |
| Webhook failure watchdog | 5 min | `webhook_events` FAILED older than 15 min → alert; payment webhook failure rate > 1% over 15 min → CRITICAL (PRD §21.5) |
| Refund reconciliation | 15 min | `PROCESSING` refunds > 15 min → fetch from Razorpay by id/receipt, apply status |
| Payout reconciliation | 15 min | `PROCESSING` payouts > 30 min → fetch by `razorpayxPayoutId`/`reference_id`, apply status |
| Disbursement SLA | 15 min | `AWAITING_EXECUTION` older than 24 h → alert HIGH (PRD §5.2, §21.5) |
| Silent-release reminder | daily | Projects `DELIVERED` ≥ 14 days, no release → push to supervisor queue |
| Reserve release | daily | Release due reserve entries without open disputes |
| Ledger reconciliation | daily | Compare yesterday's `CLIENT_PAYMENT`/`REFUND`/payout rows with Razorpay/RazorpayX settlement/reports; mismatches → alert |
| Stale order sweeper | hourly | `CREATED` orders older than 24 h → SUPERSEDED + release holds (a later capture still goes to the UNAPPLIED path safely) |

---

## 15. Testing strategy

| Layer | What | Where |
|---|---|---|
| Unit | Money maths, FY, GST split, TDS engine (table-driven incl. threshold crossing, cap at gross, FY boundary), credits cap, signature verify, mappers | `*.spec.ts` beside the code (existing pattern, mocked Prisma) |
| Integration (real Postgres via `docker compose`) | Row locks & races: two parallel captures (T-CON-01), two parallel payout executions (T-CON-02), parallel credit holds (T-CON-03), gapless numbering under rollback (AC-26), immutability triggers | `test/integration/payments/*.int-spec.ts` (new jest config) |
| Contract | Signed sample payloads for every handled event (generated with test secret) → handler effects | `test/fixtures/razorpay/*.json` |
| Security | T-SEC-01 tampered amount, T-SEC-02 bad/missing signature, T-SEC-03 replayed event id, T-SEC-04 other client's project → 404, T-SEC-05 Supervisor/Support/Client calling execute → 403, T-SEC-06 payout destination not overridable, internal-field absence scan over every client/doer endpoint (AC-02) | `test/security/payments.e2e-spec.ts` |
| PRD acceptance | AC-09, 10, 11 (cancel endpoint 422 after payment, shared with Projects), 15, 16, 17, 23, 24, 25, 26, 32 | PAY-28 |
| Sandbox E2E | Razorpay **test mode** order → checkout → webhook (via tunnel) → invoice → refund; RazorpayX test payout | PAY-29 runbook |

---

## 16. Task list

Legend: **P0** must ship for V1 · **P1** complete V1 · **P2** fast-follow. Effort: S ≤ ½ day, M 1–2 days, L 3+ days.

### Phase 0: Foundations

#### PAY-00: Security prerequisites in existing auth/users code · P0 · M
- **Depends on:** none (coordinate with auth owner)
- **Steps:** fix P1–P8 from §12.1. Add tests for each (e.g. register with `role: 'QQD'` → 400; `123456` rejected; validate2FA without tempToken → 401).
- **Acceptance:** all P1–P8 closed; existing 61 tests updated and green.

#### PAY-01: Config, env validation, raw body, throttling · P0 · S
- **Depends on:** PAY-00 (P6 shares env validation)
- **Files:** `src/config/configuration.ts`, `src/config/env.validation.ts` (+ spec), `src/main.ts`, `src/app.module.ts`, `.env.example`, `.eslintrc.js`
- **Steps:** add `payments`/`razorpay`/`razorpayx`/`company` config blocks; validate per §13.1 (fail fast, no defaults for secrets); `NestFactory.create(AppModule, { rawBody: true })`; register `ThrottlerModule` globally with sane defaults; logger redaction list; ESLint `no-restricted-properties` for `$queryRawUnsafe`/`$executeRawUnsafe`; live/test key guard (E26).
- **Acceptance:** app refuses to boot with a missing/invalid secret; secrets absent from logs; unit tests for validation.

#### PAY-02: Money, FY and crypto primitives · P0 · S
- **Files:** `src/common/money/*`, `src/common/crypto/*`
- **Steps:** currency table + `assertCurrency`; `mulBps`, `roundHalfUp`, `convertMinor` (BigInt intermediates, Decimal FX); `financialYearOf(date, 'Asia/Kolkata')`, `fyShort`, `quarterOf`; `hmacSha256`, `safeEqualHex`; AES-256-GCM `encryptField/decryptField` with key id + random 12-byte IV + auth tag; HMAC-pepper hashing helper.
- **Acceptance:** 100% branch coverage on these files; FY boundary tests (31 Mar 23:59 IST vs 1 Apr 00:00 IST); no `number` division on money.

#### PAY-03: Prisma schema & migration for payments · P0 · M
- **Depends on:** Q1 answer (or default: create §17.4/§17.5 Project/ProjectDoer)
- **Files:** `prisma/schema.prisma`, `prisma/migrations/<ts>_payments_foundation/migration.sql`
- **Steps:** add enums + models from §6.1–6.2, changes from §6.3, append raw SQL from §6.4 to the generated migration; add `config` model if absent; rename `escrowInvoiceNotify` (Q23).
- **Acceptance:** `prisma migrate dev` clean; partial unique indexes present (one live order per project, one initial payout per project_doer); integration test proves triggers block UPDATE/DELETE on `transactions`, `credits_ledger`, `audit_logs`, invoices (except pdf key), payout amounts after execution; CHECK constraints reject bad rows.

#### PAY-04: Razorpay / RazorpayX gateway wrapper · P0 · M
- **Files:** `src/modules/payments/gateway/*`
- **Steps:** typed interface `PaymentGateway` (`createOrder`, `fetchPayment`, `capturePayment`, `refund`, `fetchRefund`, `findRefundByReceipt`, `fetchDispute`) and `PayoutGateway` (`createContact`, `createFundAccount`, `createPayout`, `fetchPayout`, `findPayoutByReference`); timeouts (e.g. 10 s), no automatic retries on POST except with idempotency key; map provider errors to `{ definite: boolean, code }`; `RazorpaySignatureService` (`verifyWebhook`, `verifyCheckout`); `FakeRazorpayClient` for tests.
- **Acceptance:** unit tests with nock/mocked HTTP; secrets never included in thrown errors; signature tests incl. wrong length, uppercase hex, rotation secret.

#### PAY-05: Ledger, money audit, outbox, business config · P0 · M
- **Files:** `src/modules/payments/ledger/*`, `src/common/decorators/idempotency-key.decorator.ts`, `/admin/config/payments` controller
- **Steps:** `LedgerService.post(tx, entry)` (validates currency/amount, requires tx), `reverse(tx, id, reason)`; `MoneyAuditService.record(tx, actor, action, target, before, after, ip)`; `OutboxService.enqueue(tx, type, payload)`; `BusinessConfigService.get<T>(key)` with defaults + range validation, admin GET/PUT audited.
- **Acceptance:** ledger cannot be written outside a tx (type-level + runtime check); duplicate `(type, providerRef)` throws mapped conflict; config PUT out of range → 400.

### Phase 1: Money in

#### PAY-06: Credits read model & holds · P0 · M
- **Depends on:** PAY-03, PAY-05
- **Files:** `src/modules/payments/credits/*`
- **Steps:** `GET /credits`; `hold(tx, clientId, paise, orderId)` with conditional decrement + ledger `HOLD`; `release(tx, orderId)` (+ `HOLD_RELEASE`, idempotent via unique); `computeCreditsApplication` (§10.1).
- **Acceptance:** AC-23; parallel holds never overdraw (T-CON-03); balance == sum(ledger) invariant test.

#### PAY-07: Payment summary & payment intent · P0 · M
- **Depends on:** PAY-04, PAY-06
- **Files:** `src/modules/payments/checkout/*`, `serializers/client-payment.mapper.ts`
- **Steps:** implement §10.2; consume `project.quote_updated` / `project.cancelled` to supersede orders; throttle 10/min/user; GSTIN format validation.
- **Acceptance:** AC-10 (409); 422 on expired quote; non-owner → 404; response contains only allowlisted fields; reuse of live order works; Razorpay failure releases hold.

#### PAY-08: Webhook ingestion endpoint (Razorpay) · P0 · M
- **Depends on:** PAY-01, PAY-04, PAY-05
- **Files:** `src/modules/payments/webhooks/webhooks.controller.ts`, `webhook-ingest.service.ts`
- **Steps:** §9.1 + §10.6; payload minimisation §9.4; dispatcher registry; replay CLI/admin action for `FAILED` events (QQD/Admin only).
- **Acceptance:** T-SEC-02/03; duplicate event → 200 no side effects; unknown type → IGNORED; handler error → 500 + FAILED row.

#### PAY-09: `payment.captured` handler · P0 · L
- **Depends on:** PAY-07, PAY-08, PAY-12
- **Steps:** §10.3 fully, incl. UNAPPLIED auto-refund path (creates Refund RECOMMENDED with `isAutoUnapplied`; auto-execution policy **Q12**, default: auto-execute system refunds for UNAPPLIED only).
- **Acceptance:** AC-09, AC-25 (GBP quote → INR equivalent + FX stored), E2/E3/E5/E7/E8/E10 tests; T-CON-01 two concurrent captures → exactly one applied.

#### PAY-10: Other payment events · P0 · S
- **Steps:** `payment.failed`, `payment.authorized` (capture fallback), `order.paid` consistency.
- **Acceptance:** failed attempt recorded with reason; project status unchanged; `order.paid` before/after `payment.captured` both yield one application.

#### PAY-11: Client-reported confirmation & status polling · P0 · S
- **Steps:** §10.7; `GET /payment-status`.
- **Acceptance:** valid signature + no webhook → status unchanged (AC-09); invalid signature → 400 + alert; polling returns PAID after webhook.

#### PAY-12: Invoice numbering & GST invoice record · P0 · M
- **Depends on:** PAY-03; Q2/Q3 (defaults in §10.5)
- **Files:** `src/modules/payments/invoices/{invoice-number.service,invoices.service,gst.calculator}.ts`
- **Steps:** §10.4 + §10.5; `issueForPaymentInTx`; billing/supplier snapshots; export vs tax invoice selection by client country/currency.
- **Acceptance:** AC-26 under concurrency and rollback; numbering resets per FY; number ≤ 16 chars; GST split sums exactly to total.

#### PAY-13: Invoice PDF, storage, download, receipt event · P0 · M
- **Depends on:** PAY-12; Q15
- **Steps:** outbox consumer renders PDF (pdfkit), uploads to private storage, sets `pdfStorageKey`; `GET /projects/:id/invoice` returns signed URL ≤ 15 min (NFR-015) only to owner; emits event for Notifications to email receipt (Resend) with invoice.
- **Acceptance:** non-owner 404; URL expiry verified; PDF contains mandatory GST fields; no doer/margin info in PDF.

### Phase 2: Refunds & disputes

#### PAY-14: Refund recommend / execute / reject + liability decision · P0 · L
- **Depends on:** PAY-09
- **Files:** `src/modules/payments/refunds/*`, liability endpoint in `payouts/portal-payouts.controller.ts`
- **Steps:** §10.8; default amount rules; Support cannot execute (BR-010, FR-SV-011); liability endpoint (assigned supervisor or QQD).
- **Acceptance:** Support execute → 403; QQD execute works; over-refund blocked; refund after approval blocked; audit rows present (AC-32).

#### PAY-15: Refund webhooks, credit notes, credits return, project cancel · P0 · M
- **Depends on:** PAY-12, PAY-14
- **Steps:** `refund.created/processed/failed`; credit note via series `CN`; credits `REFUND_RETURN` (FR-CR-005); outbox `refund.completed` (Projects sets CANCELLED + Chat/Notifications per §16.2); `GET /projects/:id/credit-notes/:id`.
- **Acceptance:** credit note references original invoice; credits balance restored; duplicate webhook no double credit note.

#### PAY-16: Disputes / chargebacks · P1 · M
- **Depends on:** PAY-09, PAY-22 (reserve consume can stub until then)
- **Steps:** dispute events; evidence pack assembly (brief, chat export, delivery record, approval record, invoice; links only, generated on demand for QQD); LOST → ledger + reserve consume.
- **Acceptance:** each dispute event idempotent; alert raised on created; ledger correct on LOST.

### Phase 3: Money out

#### PAY-17: Doer payout accounts (RazorpayX contact + fund account) · P0 · M
- **Depends on:** PAY-02, PAY-04; Dolancer verification capturing details; Q20
- **Steps:** on verification approval event → create contact + fund account (bank or VPA); store encrypted details + masked identifier + bank hash; optional fund account validation; `GET /doer/payout-account` masked; blacklist hash exposed to Ban flow.
- **Acceptance:** decrypted details never in any response or log; changing payout details requires re-verification (status back to PENDING_VALIDATION).

#### PAY-18: Earnings accrual, disbursement queue, silent release, withhold · P0 · M
- **Depends on:** PAY-03, PAY-05
- **Steps:** §10.11; `GET /portal/queues/disbursement`; `POST /portal/projects/:id/release-payout`; `POST /portal/payouts/:id/withhold`.
- **Acceptance:** AC-15 (no payout row before approval/release); release before 14 days → 422; non-assigned supervisor → 404; multi-doer creates one payout per doer.

#### PAY-19: TDS engine · P0 · M
- **Depends on:** PAY-02, PAY-03; Q4
- **Steps:** §10.9 as `TdsService` with table-driven tests.
- **Acceptance:** AC-17; threshold crossing catch-up; cap at gross + carry forward; FY rollover; reversal restores totals.

#### PAY-20: Payout preview & execution · P0 · L
- **Depends on:** PAY-17, PAY-18, PAY-19
- **Steps:** §10.10; preview dry-run (no locks, no writes); step-up 2FA hook (Q13).
- **Acceptance:** AC-16 (Supervisor → 403), FR-PO-003 (no PAN → 422), T-CON-02 (parallel executes → single RazorpayX call), audit row complete.

#### PAY-21: RazorpayX webhooks, failures, retries, reversals · P0 · M
- **Depends on:** PAY-08 (ingest framework), PAY-20
- **Steps:** `/webhooks/razorpayx`; §9.3 handlers; `POST /portal/payouts/:id/retry`.
- **Acceptance:** failed payout reverses ledger/balances/FY totals exactly; retry creates new row linked by `retryOfId`; duplicate events no-op.

#### PAY-22: Margin finalisation & chargeback reserve · P1 · M
- **Depends on:** PAY-21; Q9
- **Steps:** §10.12; daily release job hook.
- **Acceptance:** reserve = 10% of margin, release at approval + 90 d; consumed on LOST dispute.

#### PAY-23: Referral rewards (client credits & doer cash bonus) · P1 · M
- **Depends on:** PAY-06, PAY-18; Q17, Q18
- **Steps:** on `project.approved`: if it is the referred client's first paid+approved project → `REFERRAL_EARNED` for **both** referrer and referred (PRD §15.1); if referred doer's first approved project → doer bonus Payout(kind REFERRAL_BONUS) added to available balance. Fraud rules: self-referral (email/phone/device), velocity > 5 in 30 days → FLAGGED, shared card fingerprint → FLAGGED.
- **Acceptance:** AC-24; one reward per referral (unique); flagged referrals not paid until reviewed.

#### PAY-24: Removed-doer balance settlement · P1 · S
- **Depends on:** PAY-20
- **Steps:** on `doer.removed`: create BALANCE_SETTLEMENT payout for cleared balance; outstanding active projects handled by Projects.
- **Acceptance:** BR-037 test: removed doer with balance gets a payout row in queue.

### Phase 4: Visibility, ops, hardening

#### PAY-25: Doer earnings endpoints, statements, TDS certificates · P1 · M
- **Depends on:** PAY-20; Q16
- **Acceptance:** gross/TDS/net on every record (FR-DO-014); no client price/identity; word "escrow" absent (FR-DO-017, test greps responses).

#### PAY-26: Ledger views & financial exports · P1 · M
- **Steps:** `/portal/ledger`, `/admin/ledger`, `/admin/exports/{ledger,tds,gst,reconciliation}` streamed CSV; CSV injection protection (prefix `'` to cells starting with `= + - @`).
- **Acceptance:** exports reconcile to ledger totals; role checks; CSV injection test.

#### PAY-27: Scheduler, reconciliation & alerts · P0 · M
- **Steps:** all jobs in §14 with advisory locks; `ops.alert` sink (log + pluggable notifier).
- **Acceptance:** each job unit-tested; running two instances does not double-run.

#### PAY-28: Security & acceptance test suite · P0 · M
- **Steps:** implement §15 security + AC tests; internal-field absence scanner that walks every client/doer route.
- **Acceptance:** CI fails if any INTERNAL field appears in a client/doer response.

#### PAY-29: Sandbox end-to-end run & runbook · P0 · S
- **Steps:** document test-mode setup (keys, webhook URL via tunnel, secrets), run golden path + refund + payout, write `docs/payments/RUNBOOK.md` (replaying webhooks, retrying payouts, rotating secrets, incident: missing webhook / failed payouts / mismatch alert).
- **Acceptance:** recorded sandbox run with screenshots/IDs; runbook reviewed.

### Appendix A: Optional tasks if quoting is assigned to Payments (Q1)

- **PAY-Q1: Quote endpoint** `POST /portal/projects/:id/quote` (QQD only): amount + currency (client's), duration hours, note ≤ 500, internal cost estimate; compute `quoteExpiresAt = deadline − duration`, block if past (FR-SV-005, AC-27); `quoteAmountInr` via FX source; increment `quoteVersion`; write `quotes_history`; emit `project.quote_set/updated`.
- **PAY-Q2: Rate reference** config table (category, scope band, currency, low/typical/high), read-only guidance endpoint for QQD (never auto-fills, FR-SV-006).

---

## 17. Suggestions

| # | Suggestion | Why |
|---|---|---|
| S1 | **One umbrella `PaymentsModule` with sub-modules** (chosen above). Alternative A: two top-level modules `payments` (in) + `payouts` (out) sharing a `ledger` module. Alternative B: a separate deployable "money service". | Umbrella keeps shared gateway/ledger/config without cross-module cycles; split later if team grows. Separate service is overkill for V1. |
| S2 | **Transactional outbox** instead of calling Notifications/Chat directly. | Guarantees events fire iff the money change committed; no lost or phantom emails. |
| S3 | **Separate DB role** for the app with `UPDATE/DELETE` revoked on ledger tables (in addition to triggers). | Defence in depth if app code is compromised. |
| S4 | **Step-up 2FA** for QQD execute actions + mandatory 2FA for QQD/Admin accounts. | Money-moving accounts are the highest-value target. |
| S5 | **Maker-checker** for refunds/payouts above a threshold (e.g. ₹25,000) or for bulk payouts. | Insider-fraud control; PRD requires immutable logs but not dual control. |
| S6 | **Redis + BullMQ** for outbox/jobs once volume grows; V1 can be DB-polling. | Reduces DB polling; better retries/visibility. |
| S7 | **Independent security review / pentest** of payments before live keys; Razorpay's own go-live checklist. | Required to back up the "secure" claim with evidence. |
| S8 | Move session tokens to **HTTP-only cookies** (NFR-011) before launch; payments pages are high-value XSS targets. | PRD requirement; currently tokens in response body. |
| S9 | Remove the existing **saved payment methods** feature in `users` module. | Conflicts with PRD (card data never on our infra; "escrow" wording). |
| S10 | Use **`Prisma.Decimal`** for FX; ban `parseFloat`/`toFixed` in money folders via ESLint. | Prevents silent float bugs. |
| S11 | Keep `doer_fy_totals` instead of single `fy_paid_total_inr` column. | Handles 1 April rollover and reversals per FY. |
| S12 | Store **settlement reconciliation** (Razorpay settlement ids & UTRs) in a later task. | Needed for finance close & GST/TDS filing accuracy. |

---

## 18. Open questions

Answer inline (`**Answer:** ...`). Defaults are what the tasks assume until answered.

| # | Question | Default assumption | Affects |
|---|---|---|---|
| Q1 | Who owns the `projects` / `project_doers` tables and the quote endpoint? Should Payments create them? Is quoting (PRD stage 3 "Money in") part of our scope? | Payments creates §17.4/§17.5 models in PAY-03 if absent; quoting **not** ours (Appendix A optional) | PAY-03, App. A |
| Q2 | Is the client quote **GST-inclusive** or exclusive? SAC code? Company GSTIN & state (Punjab)? LUT for export zero-rating in place? How are credits shown on the invoice (discount vs payment)? | Inclusive; SAC from env; intra-state = CGST+SGST; exports zero-rated under LUT; credits shown as payment adjustment | PAY-12 |
| Q3 | Where do we capture the client's **billing address / state** (place of supply) and business GSTIN: at payment or in profile? | At payment-intent (GSTIN optional) + `billingState` on profile | PAY-07, PAY-12 |
| Q4 | TDS: confirm section (**194J** professional fees 10% per PRD vs 194C contractors), current annual threshold (₹50,000 assumed), rounding to nearest rupee, and treatment when catch-up TDS exceeds a single payout's gross. | 194J, 10%, ₹50,000, round to rupee, cap at gross + carry forward | PAY-19 |
| Q5 | BR-006 says status advances only on webhook. May the reconciliation job advance status using an **authenticated server-side API fetch** when the webhook is lost? (Requires sign-off per PRD §25.5.) | No: alert only; ops replays webhook from dashboard | PAY-27 |
| Q6 | If a client pays an order created for an **older quote version** (quote edited meanwhile), refund it or accept it? | Refund automatically and ask client to pay the new quote | PAY-09 |
| Q7 | Partial refund: does the project stay active, or always move to Cancelled? Are credits returned proportionally? | Partial refund keeps project status; credits returned proportionally; full refund → Cancelled + all credits returned | PAY-15 |
| Q8 | "Full refund minus the gateway fee": exactly Razorpay fee + GST on fee for that payment? Applies to international too? | Yes, actual `fee + tax` from the payment entity | PAY-14 |
| Q9 | Margin formula: revenue ex-GST in INR − doer gross payouts − credits redeemed − gateway fees? Include refunds/chargebacks? | As stated; refunds/chargebacks reduce margin when they occur | PAY-22, P&L |
| Q10 | INR equivalent for foreign-currency payments: use Razorpay's base amount on the payment, settlement data, or an FX feed? | Razorpay payment `base_amount` (verify field) with settlement-based correction later | PAY-09 |
| Q11 | How is `quoteAmountInr` computed at quote time (FX source), given it also drives credit conversion? | Projects/QQD provides it; Payments treats it as given | PAY-06 |
| Q12 | Should system-generated refunds (double payment / stale order) execute **automatically**, or wait for QQD? | Auto-execute only for UNAPPLIED captures (no judgement involved); everything else needs QQD | PAY-09, PAY-14 |
| Q13 | Step-up 2FA on every execute? Maker-checker threshold? Bulk payout execution allowed? | 2FA required for QQD; step-up per execute; no maker-checker in V1; no bulk | PAY-20, PAY-14 |
| Q14 | Can we add **Redis** to infra (BullMQ), or should all async work be DB-backed? | DB-backed outbox + `@nestjs/schedule` | PAY-05, PAY-27 |
| Q15 | File storage provider for invoices/credit notes/certificates (S3, R2, GCS)? Region (data residency India)? | S3-compatible, India region, private bucket, SSE | PAY-13 |
| Q16 | TDS certificates (Form 16A from TRACES): uploaded manually by CA/QQD, or generated? | Uploaded manually per quarter | PAY-25 |
| Q17 | Client referral credit amount (applies to both referrer and referred)? | ₹200 each (configurable) | PAY-23 |
| Q18 | Source of **device fingerprint** for referral fraud, and do we hash card fingerprints from Razorpay? | Frontend sends a fingerprint at signup (stored hashed); card fingerprint only if Razorpay exposes a stable token (verify) | PAY-23 |
| Q19 | Razorpay account: international cards + all 6 foreign currencies enabled? Auto-capture enabled? Business model disclosed (PRD §25.2)? | Yes / yes / in progress | PAY-07, PAY-10 |
| Q20 | RazorpayX: current account number ready? Preferred mode (IMPS vs NEFT for bank)? Use fund-account validation (penny drop, has cost)? | IMPS; validation **on** for bank accounts | PAY-17, PAY-20 |
| Q21 | OK to **remove** `PaymentMethod` model and `/users/me/payment-methods` endpoints? | Yes | PAY-00 |
| Q22 | Chargeback evidence: submitted manually via Razorpay dashboard in V1, or via API? | Manual via dashboard, we only assemble the evidence pack | PAY-16 |
| Q23 | OK to rename `escrowInvoiceNotify` → `paymentInvoiceNotify` and remove `escrowProtection` from `/users/me`? | Yes | PAY-03, PAY-00 |
| Q24 | Keep `/api/v1` prefix (codebase) or switch to PRD's `/api`? | Keep `/api/v1` | all |
| Q25 | Should payouts be **auto-executed** after approval (QQD only monitors), or is a manual QQD click per payout required? PRD says "Executed by QQD only". | Manual click per payout | PAY-20 |

---

## 19. Verify against Razorpay docs

These details were written from general knowledge of Razorpay APIs and **must be confirmed against the current official docs** while implementing the named task:

| Item | Task |
|---|---|
| Webhook headers: `X-Razorpay-Signature`, `X-Razorpay-Event-Id`; webhook timeout & retry schedule | PAY-08 |
| Webhook body contains `account_id`; exact `payload.*.entity` shapes for each event in §9.2/§9.3 | PAY-08, 09, 15, 16, 21 |
| Checkout signature = HMAC-SHA256(`order_id|payment_id`, key secret) | PAY-11 |
| Order `receipt` max length; minimum amount per currency; whether orders can expire/cancel | PAY-07 |
| Payment entity fields: `fee`, `tax`, `international`, `base_amount`/`base_currency` for FX | PAY-09 |
| Refund API: idempotency support (header) and `receipt` uniqueness / lookup | PAY-14 |
| Dispute event names and lifecycle | PAY-16 |
| RazorpayX payouts: mandatory `X-Payout-Idempotency` header, `reference_id` lookup, event names, `queue_if_low_balance` | PAY-20, 21 |
| RazorpayX fund account validation API and events | PAY-17 |
| Whether the official `razorpay` Node SDK covers RazorpayX endpoints | PAY-04 |

---

## 20. Progress tracker

| Task | Title | Priority | Status | PR |
|---|---|---|---|---|
| PAY-00 | Security prerequisites | P0 | ☑ Done (P8 rate limiting closed in PAY-01) | |
| PAY-01 | Config, env validation, raw body, throttling | P0 | ☑ Done | |
| PAY-02 | Money/FY/crypto primitives | P0 | ☑ Done (100% branch coverage; `safeEqualHex` moved from the gateway to `common/crypto`) | |
| PAY-03 | Prisma schema & migration | P0 | ☑ Done (migration generated via `migrate diff`; DB integration test `test/payments-schema.e2e-spec.ts` needs TEST_DATABASE_URL) | |
| PAY-04 | Gateway wrapper | P0 | ☑ Done (fetch-based, no SDK dep) | |
| PAY-05 | Ledger, audit, outbox, config | P0 | ☑ Done (outbox dispatcher itself is PAY-27; DB integration test `test/payments-ledger.e2e-spec.ts`) | |
| PAY-06 | Credits & holds | P0 | ☑ Done (`GET /credits`, `hold`/`release`, `computeCreditsApplication`; DB integration test `test/payments-credits.e2e-spec.ts` needs TEST_DATABASE_URL) | |
| PAY-07 | Payment summary & intent | P0 | ☑ Done (`GET /projects/:id/payment-summary`, `POST /projects/:id/payment-intent`; `CheckoutService.supersedeLiveOrdersForProject` is the hook Projects must call from quote-update/cancel transactions; DB integration test `test/payments-checkout.e2e-spec.ts` needs TEST_DATABASE_URL) | |
| PAY-08 | Webhook ingestion | P0 | ☐ | |
| PAY-09 | payment.captured handler | P0 | ☐ | |
| PAY-10 | Other payment events | P0 | ☐ | |
| PAY-11 | Client confirmation & polling | P0 | ☐ | |
| PAY-12 | Invoice numbering & GST record | P0 | ☐ | |
| PAY-13 | Invoice PDF & download | P0 | ☐ | |
| PAY-14 | Refund recommend/execute + liability | P0 | ☐ | |
| PAY-15 | Refund webhooks & credit notes | P0 | ☐ | |
| PAY-16 | Disputes / chargebacks | P1 | ☐ | |
| PAY-17 | Doer payout accounts | P0 | ☐ | |
| PAY-18 | Earnings accrual & disbursement queue | P0 | ☐ | |
| PAY-19 | TDS engine | P0 | ☐ | |
| PAY-20 | Payout execution | P0 | ☐ | |
| PAY-21 | RazorpayX webhooks & retries | P0 | ☐ | |
| PAY-22 | Margin & reserve | P1 | ☐ | |
| PAY-23 | Referral rewards | P1 | ☐ | |
| PAY-24 | Removed-doer settlement | P1 | ☐ | |
| PAY-25 | Doer earnings endpoints | P1 | ☐ | |
| PAY-26 | Ledger views & exports | P1 | ☐ | |
| PAY-27 | Scheduler & reconciliation | P0 | ☐ | |
| PAY-28 | Security & acceptance tests | P0 | ☐ | |
| PAY-29 | Sandbox E2E & runbook | P0 | ☐ | |

### Suggested build order (critical path)

```
PAY-00 → PAY-01 → PAY-02 → PAY-03 → PAY-04 → PAY-05
        → PAY-06 → PAY-07 → PAY-08 → PAY-12 → PAY-09 → PAY-10 → PAY-11 → PAY-13     (money in works: PRD stage 3 exit)
        → PAY-14 → PAY-15                                                           (refunds)
        → PAY-17 → PAY-18 → PAY-19 → PAY-20 → PAY-21                                (money out: PRD stage 7 exit)
        → PAY-27 → PAY-28 → PAY-22 → PAY-16 → PAY-23 → PAY-24 → PAY-25 → PAY-26 → PAY-29
```
