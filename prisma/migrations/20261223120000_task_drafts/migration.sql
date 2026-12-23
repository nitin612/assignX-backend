-- AD-2: task drafts (docs/specs/task-drafts.md). Adds only; no existing row is changed or deleted.
-- Existing projects keep their budget, budget type, phase and milestone values; only the NOT NULL
-- and the defaults are removed, so new tasks can leave them empty (spec 7.10).

-- CreateEnum
CREATE TYPE "TaskCategory" AS ENUM ('WRITING_CONTENT', 'DESIGN', 'CREATIVE_MEDIA', 'IT_SOFTWARE', 'AI_AUTOMATION', 'MARKETING', 'RESEARCH_BUSINESS', 'SOMETHING_ELSE');

-- CreateEnum
CREATE TYPE "TaskTiming" AS ENUM ('NO_FIXED_DEADLINE', 'WITHIN_24_HOURS', 'TWO_TO_THREE_DAYS', 'WITHIN_A_WEEK', 'CUSTOM_DATE');

-- AlterTable
ALTER TABLE "project_attachments" ADD COLUMN     "draft_file_id" UUID;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "category_answers" JSONB,
ADD COLUMN     "custom_date" DATE,
ADD COLUMN     "extra_notes" TEXT,
ADD COLUMN     "refund_policy_version" TEXT,
ADD COLUMN     "task_category" "TaskCategory",
ADD COLUMN     "terms_accepted_at" TIMESTAMP(3),
ADD COLUMN     "terms_version" TEXT,
ADD COLUMN     "timing" "TaskTiming",
ALTER COLUMN "budget_type" DROP NOT NULL,
ALTER COLUMN "budget_type" DROP DEFAULT,
ALTER COLUMN "estimated_budget" DROP NOT NULL,
ALTER COLUMN "estimated_budget" DROP DEFAULT,
ALTER COLUMN "current_phase" DROP NOT NULL,
ALTER COLUMN "current_phase" DROP DEFAULT,
ALTER COLUMN "current_milestone" DROP NOT NULL,
ALTER COLUMN "current_milestone" DROP DEFAULT;

-- CreateTable
CREATE TABLE "task_drafts" (
    "id" UUID NOT NULL,
    "key_hash" TEXT,
    "client_id" UUID,
    "category" "TaskCategory",
    "description" TEXT,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "extra_notes" TEXT,
    "timing" "TaskTiming" NOT NULL DEFAULT 'NO_FIXED_DEADLINE',
    "custom_date" DATE,
    "urgency" "ProjectUrgency" NOT NULL DEFAULT 'STANDARD',
    "terms_accepted_at" TIMESTAMP(3),
    "terms_version" TEXT,
    "refund_policy_version" TEXT,
    "step" INTEGER NOT NULL DEFAULT 1,
    "submitted_at" TIMESTAMP(3),
    "submitted_project_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_draft_files" (
    "id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "file_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_draft_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "task_drafts_key_hash_key" ON "task_drafts"("key_hash");

-- CreateIndex
CREATE UNIQUE INDEX "task_drafts_submitted_project_id_key" ON "task_drafts"("submitted_project_id");

-- CreateIndex
CREATE INDEX "task_drafts_client_id_idx" ON "task_drafts"("client_id");

-- CreateIndex
CREATE INDEX "task_drafts_last_changed_at_idx" ON "task_drafts"("last_changed_at");

-- CreateIndex
CREATE INDEX "task_drafts_submitted_at_idx" ON "task_drafts"("submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "task_draft_files_storage_key_key" ON "task_draft_files"("storage_key");

-- CreateIndex
CREATE INDEX "task_draft_files_draft_id_idx" ON "task_draft_files"("draft_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_attachments_draft_file_id_key" ON "project_attachments"("draft_file_id");

-- AddForeignKey
ALTER TABLE "project_attachments" ADD CONSTRAINT "project_attachments_draft_file_id_fkey" FOREIGN KEY ("draft_file_id") REFERENCES "task_draft_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_drafts" ADD CONSTRAINT "task_drafts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_drafts" ADD CONSTRAINT "task_drafts_submitted_project_id_fkey" FOREIGN KEY ("submitted_project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_draft_files" ADD CONSTRAINT "task_draft_files_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "task_drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One unfinished draft per account (spec 2.7). Submitted drafts are not limited.
-- Not expressible in schema.prisma: never use `prisma db push`, which would drop it.
CREATE UNIQUE INDEX "task_drafts_one_unfinished_per_client"
  ON "task_drafts" ("client_id")
  WHERE "submitted_at" IS NULL AND "client_id" IS NOT NULL;
