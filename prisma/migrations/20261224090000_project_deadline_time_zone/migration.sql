-- AD-9: the deadline as an exact moment, and the client's time zone it was counted in.
-- Both columns are nullable, so existing rows stay valid. Nothing is deleted or rewritten.
-- Rollback (Prisma has no down migrations; run as a new reversing migration):
--   ALTER TABLE "projects" DROP COLUMN "deadline_at", DROP COLUMN "client_time_zone";
ALTER TABLE "projects" ADD COLUMN "deadline_at" TIMESTAMPTZ(3),
ADD COLUMN "client_time_zone" TEXT;
