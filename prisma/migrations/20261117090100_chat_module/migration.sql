-- CreateEnum
CREATE TYPE "ChatChannel" AS ENUM ('CLIENT', 'INTERNAL');

-- CreateEnum
CREATE TYPE "MessageSenderRole" AS ENUM ('CLIENT', 'COORDINATOR', 'EXPERT', 'SUPPORT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "MessageState" AS ENUM ('PENDING', 'DELIVERED', 'HELD', 'APPROVED', 'REMOVED');

-- CreateEnum
CREATE TYPE "HeldReason" AS ENUM ('CONTACT_DETAILS', 'IDENTITY_REVEAL', 'SCREENING_UNAVAILABLE');

-- CreateEnum
CREATE TYPE "ProjectDoerStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'REMOVED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "LiabilityDecision" AS ENUM ('NOT_AT_FAULT', 'PARTIAL', 'AT_FAULT');

-- CreateEnum
CREATE TYPE "DoerPayoutStatus" AS ENUM ('PENDING', 'RELEASED', 'WITHHELD', 'FAILED');

-- CreateEnum
CREATE TYPE "AttachmentKind" AS ENUM ('BRIEF', 'CHAT', 'SNAPSHOT', 'DELIVERABLE', 'QUALITY_REPORT', 'REVISION');

-- AlterTable
ALTER TABLE "project_attachments" ADD COLUMN     "kind" "AttachmentKind" NOT NULL DEFAULT 'BRIEF',
ADD COLUMN     "message_id" UUID,
ADD COLUMN     "storage_key" TEXT,
ADD COLUMN     "uploaded_by_role" "MessageSenderRole";

-- CreateTable
CREATE TABLE "project_doers" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "doer_id" UUID NOT NULL,
    "discipline" TEXT NOT NULL,
    "payout_amount_inr" INTEGER NOT NULL,
    "tds_amount_inr" INTEGER,
    "net_payout_inr" INTEGER,
    "scope_note" TEXT,
    "working_link" TEXT,
    "offered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "offer_expires_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "status" "ProjectDoerStatus" NOT NULL DEFAULT 'OFFERED',
    "liability_decision" "LiabilityDecision",
    "payout_status" "DoerPayoutStatus" NOT NULL DEFAULT 'PENDING',
    "terms_accepted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_doers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "channel" "ChatChannel" NOT NULL,
    "sender_role" "MessageSenderRole" NOT NULL,
    "sender_id" UUID,
    "discipline" TEXT,
    "body" TEXT NOT NULL,
    "state" "MessageState" NOT NULL DEFAULT 'PENDING',
    "held_reason" "HeldReason",
    "screening_note" TEXT,
    "system_event" TEXT,
    "client_message_id" TEXT,
    "screened_at" TIMESTAMP(3),
    "moderated_by" UUID,
    "moderated_at" TIMESTAMP(3),
    "moderation_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_doers_doer_id_status_idx" ON "project_doers"("doer_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "project_doers_project_id_doer_id_key" ON "project_doers"("project_id", "doer_id");

-- CreateIndex
CREATE INDEX "messages_project_id_channel_created_at_idx" ON "messages"("project_id", "channel", "created_at");

-- CreateIndex
CREATE INDEX "messages_state_created_at_idx" ON "messages"("state", "created_at");

-- CreateIndex
CREATE INDEX "messages_sender_id_created_at_idx" ON "messages"("sender_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "messages_sender_id_client_message_id_key" ON "messages"("sender_id", "client_message_id");

-- CreateIndex
CREATE INDEX "project_attachments_message_id_idx" ON "project_attachments"("message_id");

-- AddForeignKey
ALTER TABLE "project_attachments" ADD CONSTRAINT "project_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doers" ADD CONSTRAINT "project_doers_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doers" ADD CONSTRAINT "project_doers_doer_id_fkey" FOREIGN KEY ("doer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_moderated_by_fkey" FOREIGN KEY ("moderated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

