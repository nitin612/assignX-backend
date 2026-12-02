-- CreateEnum
CREATE TYPE "public"."BudgetType" AS ENUM ('FIXED', 'RANGE', 'ESTIMATE');

-- CreateEnum
CREATE TYPE "public"."ProjectStatus" AS ENUM ('DRAFT', 'UNDER_REVIEW', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "public"."TimelineType" AS ENUM ('ASAP', 'DEADLINE', 'FLEXIBLE');

-- CreateEnum
CREATE TYPE "public"."WorkCategory" AS ENUM ('WEBSITE_DEVELOPMENT', 'MOBILE_APP_DEVELOPMENT', 'UI_UX_DESIGN', 'VIDEO_EDITING', 'AI_AUTOMATION', 'GRAPHIC_DESIGN', 'DIGITAL_MARKETING', 'CONTENT_WRITING', 'OTHER');

-- CreateTable
CREATE TABLE "public"."milestones" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "due_date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "approval_status" TEXT NOT NULL DEFAULT 'Unsubmitted',
    "deliverables_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."project_activities" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'STATUS_UPDATE',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "author_name" TEXT NOT NULL,
    "author_role" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."project_attachments" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_url" TEXT NOT NULL,
    "file_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "uploaded_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."project_phases" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "tasks" JSONB NOT NULL DEFAULT '[]',
    "completed_date" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_phases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."projects" (
    "id" UUID NOT NULL,
    "project_code" TEXT NOT NULL,
    "client_id" UUID NOT NULL,
    "supervisor_id" UUID,
    "title" TEXT NOT NULL,
    "category" "public"."WorkCategory" NOT NULL,
    "outcome_description" TEXT NOT NULL,
    "detailed_description" TEXT,
    "required_features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reference_links" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "preferred_tech" TEXT,
    "additional_notes" TEXT,
    "budget_type" "public"."BudgetType" NOT NULL DEFAULT 'RANGE',
    "budget_min" INTEGER,
    "budget_max" INTEGER,
    "budget_fixed" INTEGER,
    "estimated_budget" INTEGER NOT NULL DEFAULT 75000,
    "paid_amount" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR (₹)',
    "timeline_type" "public"."TimelineType" NOT NULL DEFAULT 'DEADLINE',
    "deadline_date" DATE,
    "deadline_text" TEXT,
    "status" "public"."ProjectStatus" NOT NULL DEFAULT 'UNDER_REVIEW',
    "progress" INTEGER NOT NULL DEFAULT 5,
    "current_phase" TEXT NOT NULL DEFAULT 'Phase 1: Architecture & Scope Definition',
    "current_milestone" TEXT NOT NULL DEFAULT 'Milestone 1: Discovery & Technical Specification',
    "is_quick_created" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."supervisors" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "specialization" TEXT NOT NULL,
    "categories" "public"."WorkCategory"[],
    "rating" DECIMAL(3,2) NOT NULL DEFAULT 4.95,
    "reviews_count" INTEGER NOT NULL DEFAULT 0,
    "avatar_url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Available',
    "response_time" TEXT NOT NULL DEFAULT '< 30 mins',
    "email" TEXT,
    "phone" TEXT,
    "bio" TEXT,
    "active_projects" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supervisors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "projects_client_id_status_idx" ON "public"."projects"("client_id" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "projects_project_code_key" ON "public"."projects"("project_code" ASC);

-- AddForeignKey
ALTER TABLE "public"."milestones" ADD CONSTRAINT "milestones_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."project_activities" ADD CONSTRAINT "project_activities_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."project_attachments" ADD CONSTRAINT "project_attachments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."project_phases" ADD CONSTRAINT "project_phases_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."projects" ADD CONSTRAINT "projects_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."projects" ADD CONSTRAINT "projects_supervisor_id_fkey" FOREIGN KEY ("supervisor_id") REFERENCES "public"."supervisors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."supervisors" ADD CONSTRAINT "supervisors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

