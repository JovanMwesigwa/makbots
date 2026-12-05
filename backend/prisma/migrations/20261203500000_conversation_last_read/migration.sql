-- When the user last saw each conversation; existing ones count as read.
ALTER TABLE "conversations" ADD COLUMN "last_read_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "conversations" SET "last_read_at" = "last_message_at";
