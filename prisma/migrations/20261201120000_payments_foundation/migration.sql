-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('DRAFT', 'AWAITING_QUOTE', 'AWAITING_PAYMENT', 'IN_PROGRESS', 'DELIVERED', 'REVISION_REQUESTED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProjectUrgency" AS ENUM ('STANDARD', 'URGENT', 'EXPRESS');

-- CreateEnum
CREATE TYPE "CancellationReason" AS ENUM ('CLIENT_CANCELLED', 'QUOTE_EXPIRED', 'REFUNDED', 'ADMIN');

-- CreateEnum
CREATE TYPE "ProjectDoerStatus" AS ENUM ('INVITED', 'ACCEPTED', 'DECLINED', 'REMOVED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "LiabilityDecision" AS ENUM ('PENDING', 'NOT_AT_FAULT', 'AT_FAULT');

-- CreateEnum
CREATE TYPE "ProjectDoerPayoutStatus" AS ENUM ('NONE', 'PENDING', 'AVAILABLE', 'WITHHELD', 'PAID');

-- CreateEnum
CREATE TYPE "CurrencyCode" AS ENUM ('INR', 'USD', 'GBP', 'AUD', 'EUR', 'AED', 'CAD');

-- CreateEnum
CREATE TYPE "PaymentOrderStatus" AS ENUM ('CREATED', 'ATTEMPTED', 'PAID', 'SUPERSEDED', 'UNAPPLIED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('AUTHORIZED', 'CAPTURED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "WebhookProvider" AS ENUM ('RAZORPAY', 'RAZORPAYX');

-- CreateEnum
CREATE TYPE "WebhookEventStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('CLIENT_PAYMENT', 'GATEWAY_FEE', 'CREDIT_REDEMPTION', 'REFUND', 'CHARGEBACK', 'CHARGEBACK_FEE', 'DOER_PAYOUT', 'TDS_WITHHELD', 'RESERVE_HOLD', 'RESERVE_RELEASE', 'RESERVE_CONSUMED', 'REFERRAL_BONUS', 'REVERSAL');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('IN', 'OUT', 'NONE');

-- CreateEnum
CREATE TYPE "InvoiceType" AS ENUM ('TAX_INVOICE', 'EXPORT_INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "CreditEntryType" AS ENUM ('REFERRAL_EARNED', 'HOLD', 'HOLD_RELEASE', 'REFUND_RETURN', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "RefundKind" AS ENUM ('FULL', 'PARTIAL');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('RECOMMENDED', 'REJECTED', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'ACTION_REQUIRED', 'WON', 'LOST', 'CLOSED');

-- CreateEnum
CREATE TYPE "ReserveStatus" AS ENUM ('HELD', 'RELEASED', 'CONSUMED');

-- CreateEnum
CREATE TYPE "PayoutKind" AS ENUM ('PROJECT', 'REFERRAL_BONUS', 'BALANCE_SETTLEMENT');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('AWAITING_EXECUTION', 'WITHHELD', 'PROCESSING', 'PROCESSED', 'FAILED', 'REVERSED');

-- CreateEnum
CREATE TYPE "PayoutAccountStatus" AS ENUM ('PENDING_VALIDATION', 'ACTIVE', 'VALIDATION_FAILED', 'DISABLED');

-- CreateEnum
CREATE TYPE "ReferralKind" AS ENUM ('CLIENT', 'DOER');

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('PENDING', 'FLAGGED', 'REWARDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'DISPATCHED', 'FAILED');

-- DropForeignKey
ALTER TABLE "payment_methods" DROP CONSTRAINT "payment_methods_user_id_fkey";

-- AlterTable
ALTER TABLE "client_profiles" RENAME COLUMN "escrow_invoice_notify" TO "payment_invoice_notify";
ALTER TABLE "client_profiles"
ADD COLUMN     "billing_address" JSONB,
ADD COLUMN     "billing_state" TEXT;

-- DropTable
DROP TABLE "payment_methods";

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "client_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "urgency" "ProjectUrgency" NOT NULL DEFAULT 'STANDARD',
    "title" TEXT NOT NULL,
    "status" "ProjectStatus" NOT NULL DEFAULT 'DRAFT',
    "cancellation_reason" "CancellationReason",
    "quote_amount_minor" INTEGER,
    "quote_currency" "CurrencyCode",
    "quote_amount_inr_paise" INTEGER,
    "quote_expires_at" TIMESTAMP(3),
    "quote_note" TEXT,
    "quote_version" INTEGER NOT NULL DEFAULT 0,
    "expected_doer_cost_inr" INTEGER,
    "credits_applied_inr" INTEGER NOT NULL DEFAULT 0,
    "razorpay_order_id" TEXT,
    "razorpay_payment_id" TEXT,
    "invoice_number" TEXT,
    "fx_rate" DECIMAL(18,8),
    "paid_at" TIMESTAMP(3),
    "margin_inr" INTEGER,
    "payout_released_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "approved_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_doers" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "doer_id" UUID NOT NULL,
    "discipline" TEXT NOT NULL,
    "payout_amount_inr" INTEGER NOT NULL,
    "status" "ProjectDoerStatus" NOT NULL DEFAULT 'INVITED',
    "liability_decision" "LiabilityDecision" NOT NULL DEFAULT 'PENDING',
    "tds_amount_inr" INTEGER,
    "net_payout_inr" INTEGER,
    "payout_status" "ProjectDoerPayoutStatus" NOT NULL DEFAULT 'NONE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_doers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "config" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "config_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "payment_orders" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "quote_version" INTEGER NOT NULL,
    "currency" "CurrencyCode" NOT NULL,
    "quote_amount_minor" INTEGER NOT NULL,
    "quote_amount_inr_paise" INTEGER NOT NULL,
    "credits_applied_paise" INTEGER NOT NULL DEFAULT 0,
    "credits_applied_minor" INTEGER NOT NULL DEFAULT 0,
    "payable_minor" INTEGER NOT NULL,
    "razorpay_order_id" TEXT NOT NULL,
    "receipt" TEXT NOT NULL,
    "status" "PaymentOrderStatus" NOT NULL DEFAULT 'CREATED',
    "idempotency_key" TEXT NOT NULL,
    "business_gstin" TEXT,
    "client_reported_at" TIMESTAMP(3),
    "client_reported_payment_id" TEXT,
    "superseded_at" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "payment_order_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "razorpay_payment_id" TEXT NOT NULL,
    "status" "PaymentStatus" NOT NULL,
    "applied" BOOLEAN NOT NULL DEFAULT false,
    "currency" "CurrencyCode" NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "amount_refunded_minor" INTEGER NOT NULL DEFAULT 0,
    "inr_equivalent_paise" INTEGER,
    "fx_rate" DECIMAL(18,8),
    "fx_rate_source" TEXT,
    "gateway_fee_paise" INTEGER,
    "gateway_tax_paise" INTEGER,
    "method" TEXT,
    "international" BOOLEAN NOT NULL DEFAULT false,
    "instrument_fingerprint_hash" TEXT,
    "error_code" TEXT,
    "error_reason" TEXT,
    "captured_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" "WebhookProvider" NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "payload" JSONB NOT NULL,
    "status" "WebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL,
    "type" "LedgerEntryType" NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "project_id" UUID,
    "user_id" UUID,
    "amount_minor" INTEGER NOT NULL,
    "currency" "CurrencyCode" NOT NULL,
    "inr_equivalent_paise" INTEGER NOT NULL,
    "fx_rate" DECIMAL(18,8),
    "provider" TEXT,
    "provider_ref" TEXT,
    "reversal_of_id" UUID,
    "actor_id" UUID,
    "actor_role" TEXT,
    "memo" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_sequences" (
    "id" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "type" "InvoiceType" NOT NULL,
    "financial_year" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "project_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "payment_id" UUID,
    "original_invoice_id" UUID,
    "refund_id" UUID,
    "currency" "CurrencyCode" NOT NULL,
    "taxable_minor" INTEGER NOT NULL,
    "cgst_minor" INTEGER NOT NULL DEFAULT 0,
    "sgst_minor" INTEGER NOT NULL DEFAULT 0,
    "igst_minor" INTEGER NOT NULL DEFAULT 0,
    "total_minor" INTEGER NOT NULL,
    "credits_applied_minor" INTEGER NOT NULL DEFAULT 0,
    "amount_paid_minor" INTEGER NOT NULL,
    "sac_code" TEXT NOT NULL,
    "place_of_supply" TEXT,
    "client_gstin" TEXT,
    "is_export" BOOLEAN NOT NULL DEFAULT false,
    "billing_snapshot" JSONB NOT NULL,
    "supplier_snapshot" JSONB NOT NULL,
    "pdf_storage_key" TEXT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credits_ledger" (
    "id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "type" "CreditEntryType" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "balance_after_paise" INTEGER NOT NULL,
    "project_id" UUID,
    "payment_order_id" UUID,
    "refund_id" UUID,
    "referral_id" UUID,
    "reason" TEXT NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credits_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referrals" (
    "id" UUID NOT NULL,
    "kind" "ReferralKind" NOT NULL,
    "referrer_id" UUID NOT NULL,
    "referred_id" UUID NOT NULL,
    "code_used" TEXT NOT NULL,
    "status" "ReferralStatus" NOT NULL DEFAULT 'PENDING',
    "qualifying_project_id" UUID,
    "fraud_signals" JSONB NOT NULL DEFAULT '[]',
    "reward_paise" INTEGER,
    "rewarded_at" TIMESTAMP(3),
    "reviewed_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "ticket_id" UUID,
    "kind" "RefundKind" NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'RECOMMENDED',
    "currency" "CurrencyCode" NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "gateway_fee_retained_minor" INTEGER NOT NULL DEFAULT 0,
    "inr_equivalent_paise" INTEGER,
    "credits_to_return_paise" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "is_auto_unapplied" BOOLEAN NOT NULL DEFAULT false,
    "recommended_by_id" UUID,
    "recommended_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "razorpay_refund_id" TEXT,
    "failure_reason" TEXT,
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes" (
    "id" UUID NOT NULL,
    "razorpay_dispute_id" TEXT NOT NULL,
    "payment_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "status" "DisputeStatus" NOT NULL,
    "currency" "CurrencyCode" NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "amount_deducted_minor" INTEGER NOT NULL DEFAULT 0,
    "reason_code" TEXT,
    "respond_by" TIMESTAMP(3),
    "evidence_submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reserve_entries" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "status" "ReserveStatus" NOT NULL DEFAULT 'HELD',
    "held_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "release_at" TIMESTAMP(3) NOT NULL,
    "released_at" TIMESTAMP(3),
    "consumed_at" TIMESTAMP(3),
    "dispute_id" UUID,

    CONSTRAINT "reserve_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doer_payout_accounts" (
    "id" UUID NOT NULL,
    "doer_id" UUID NOT NULL,
    "method" "PayoutMethod" NOT NULL,
    "account_holder_name" TEXT NOT NULL,
    "masked_identifier" TEXT NOT NULL,
    "details_encrypted" TEXT NOT NULL,
    "encryption_key_id" TEXT NOT NULL,
    "bank_identifier_hash" TEXT NOT NULL,
    "razorpayx_contact_id" TEXT,
    "razorpayx_fund_account_id" TEXT,
    "status" "PayoutAccountStatus" NOT NULL DEFAULT 'PENDING_VALIDATION',
    "validated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doer_payout_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doer_fy_totals" (
    "id" UUID NOT NULL,
    "doer_id" UUID NOT NULL,
    "financial_year" TEXT NOT NULL,
    "gross_paid_paise" BIGINT NOT NULL DEFAULT 0,
    "tds_deducted_paise" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doer_fy_totals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "kind" "PayoutKind" NOT NULL,
    "doer_id" UUID NOT NULL,
    "project_doer_id" UUID,
    "project_id" UUID,
    "referral_id" UUID,
    "retry_of_id" UUID,
    "status" "PayoutStatus" NOT NULL DEFAULT 'AWAITING_EXECUTION',
    "gross_paise" INTEGER NOT NULL,
    "tds_paise" INTEGER,
    "net_paise" INTEGER,
    "tds_rate_bps" INTEGER,
    "financial_year" TEXT,
    "fy_cumulative_before_paise" BIGINT,
    "liability_note" TEXT,
    "razorpayx_payout_id" TEXT,
    "payout_mode" TEXT,
    "utr" TEXT,
    "failure_reason" TEXT,
    "eligible_at" TIMESTAMP(3) NOT NULL,
    "executed_by_id" UUID,
    "executed_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tds_certificates" (
    "id" UUID NOT NULL,
    "doer_id" UUID NOT NULL,
    "financial_year" TEXT NOT NULL,
    "quarter" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tds_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatched_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "projects_code_key" ON "projects"("code");

-- CreateIndex
CREATE INDEX "projects_status_idx" ON "projects"("status");

-- CreateIndex
CREATE INDEX "projects_client_id_idx" ON "projects"("client_id");

-- CreateIndex
CREATE INDEX "project_doers_doer_id_idx" ON "project_doers"("doer_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_doers_project_id_doer_id_key" ON "project_doers"("project_id", "doer_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_orders_razorpay_order_id_key" ON "payment_orders"("razorpay_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_orders_receipt_key" ON "payment_orders"("receipt");

-- CreateIndex
CREATE INDEX "payment_orders_project_id_status_idx" ON "payment_orders"("project_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_orders_client_id_idempotency_key_key" ON "payment_orders"("client_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payments_razorpay_payment_id_key" ON "payments"("razorpay_payment_id");

-- CreateIndex
CREATE INDEX "payments_project_id_idx" ON "payments"("project_id");

-- CreateIndex
CREATE INDEX "webhook_events_status_received_at_idx" ON "webhook_events"("status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_event_id_key" ON "webhook_events"("provider", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_reversal_of_id_key" ON "transactions"("reversal_of_id");

-- CreateIndex
CREATE INDEX "transactions_project_id_idx" ON "transactions"("project_id");

-- CreateIndex
CREATE INDEX "transactions_user_id_created_at_idx" ON "transactions"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_type_provider_ref_key" ON "transactions"("type", "provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_sequences_series_financial_year_key" ON "invoice_sequences"("series", "financial_year");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_refund_id_key" ON "invoices"("refund_id");

-- CreateIndex
CREATE INDEX "invoices_project_id_idx" ON "invoices"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_type_financial_year_sequence_key" ON "invoices"("type", "financial_year", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "credits_ledger_refund_id_key" ON "credits_ledger"("refund_id");

-- CreateIndex
CREATE INDEX "credits_ledger_client_id_created_at_idx" ON "credits_ledger"("client_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "credits_ledger_type_payment_order_id_key" ON "credits_ledger"("type", "payment_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "referrals_referred_id_key" ON "referrals"("referred_id");

-- CreateIndex
CREATE INDEX "referrals_referrer_id_status_idx" ON "referrals"("referrer_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_razorpay_refund_id_key" ON "refunds"("razorpay_refund_id");

-- CreateIndex
CREATE INDEX "refunds_status_created_at_idx" ON "refunds"("status", "created_at");

-- CreateIndex
CREATE INDEX "refunds_project_id_idx" ON "refunds"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "disputes_razorpay_dispute_id_key" ON "disputes"("razorpay_dispute_id");

-- CreateIndex
CREATE UNIQUE INDEX "reserve_entries_project_id_key" ON "reserve_entries"("project_id");

-- CreateIndex
CREATE INDEX "reserve_entries_status_release_at_idx" ON "reserve_entries"("status", "release_at");

-- CreateIndex
CREATE UNIQUE INDEX "doer_payout_accounts_doer_id_key" ON "doer_payout_accounts"("doer_id");

-- CreateIndex
CREATE UNIQUE INDEX "doer_payout_accounts_razorpayx_fund_account_id_key" ON "doer_payout_accounts"("razorpayx_fund_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "doer_fy_totals_doer_id_financial_year_key" ON "doer_fy_totals"("doer_id", "financial_year");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_referral_id_key" ON "payouts"("referral_id");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_retry_of_id_key" ON "payouts"("retry_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_razorpayx_payout_id_key" ON "payouts"("razorpayx_payout_id");

-- CreateIndex
CREATE INDEX "payouts_status_eligible_at_idx" ON "payouts"("status", "eligible_at");

-- CreateIndex
CREATE INDEX "payouts_doer_id_created_at_idx" ON "payouts"("doer_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tds_certificates_doer_id_financial_year_quarter_key" ON "tds_certificates"("doer_id", "financial_year", "quarter");

-- CreateIndex
CREATE INDEX "outbox_events_status_available_at_idx" ON "outbox_events"("status", "available_at");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doers" ADD CONSTRAINT "project_doers_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payment_order_id_fkey" FOREIGN KEY ("payment_order_id") REFERENCES "payment_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===== Raw SQL (spec §6.4) =====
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
