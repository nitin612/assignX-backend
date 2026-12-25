-- AD-11: work (docs/specs/work.md, section 9). Adds only: two tables, one nullable column and
-- indexes. No existing row is changed or deleted.
-- Rollback (Prisma has no down migrations; run as a new reversing migration):
--   DROP TABLE "task_request_keys";
--   DROP TABLE "task_uploads";
--   DROP INDEX "projects_client_id_updated_at_idx";
--   ALTER TABLE "projects" DROP COLUMN "cancel_reason";

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "cancel_reason" VARCHAR(500);

-- CreateTable
CREATE TABLE "task_uploads" (
    "id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "file_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "attached_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_uploads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_request_keys" (
    "client_id" UUID NOT NULL,
    "request_key" VARCHAR(200) NOT NULL,
    "project_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_request_keys_pkey" PRIMARY KEY ("client_id","request_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "task_uploads_storage_key_key" ON "task_uploads"("storage_key");

-- CreateIndex
CREATE INDEX "task_uploads_client_id_created_at_idx" ON "task_uploads"("client_id", "created_at");

-- CreateIndex
CREATE INDEX "task_uploads_attached_at_created_at_idx" ON "task_uploads"("attached_at", "created_at");

-- CreateIndex
CREATE INDEX "projects_client_id_updated_at_idx" ON "projects"("client_id", "updated_at");

-- AddForeignKey
ALTER TABLE "task_uploads" ADD CONSTRAINT "task_uploads_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_request_keys" ADD CONSTRAINT "task_request_keys_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_request_keys" ADD CONSTRAINT "task_request_keys_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

