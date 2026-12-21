-- CH-003: hold SLA markers (supervisor alerted at 15 min, QQD at 30 min)
-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "sla_escalated_at" TIMESTAMP(3),
ADD COLUMN     "sla_notified_at" TIMESTAMP(3);

