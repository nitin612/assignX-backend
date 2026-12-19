-- CH-002: idempotency key for lifecycle system messages
ALTER TABLE "messages" ADD COLUMN "system_event_id" TEXT;

CREATE UNIQUE INDEX "messages_system_event_id_key" ON "messages"("system_event_id");
