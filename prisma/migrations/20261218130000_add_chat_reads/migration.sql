-- CH-004: per-reader position in each chat channel (unread counts)
-- CreateTable
CREATE TABLE "chat_reads" (
    "user_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "channel" "ChatChannel" NOT NULL,
    "last_read_message_id" UUID,
    "last_read_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_reads_pkey" PRIMARY KEY ("user_id","project_id","channel")
);

-- AddForeignKey
ALTER TABLE "chat_reads" ADD CONSTRAINT "chat_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_reads" ADD CONSTRAINT "chat_reads_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

