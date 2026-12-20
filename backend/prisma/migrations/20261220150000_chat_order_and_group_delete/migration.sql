-- AlterTable
ALTER TABLE "users" ADD COLUMN "chat_order" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "memberships" ADD COLUMN "team_chat_made" BOOLEAN NOT NULL DEFAULT false;

-- Members who already have a group chat had their first one made.
UPDATE "memberships" m SET "team_chat_made" = true
WHERE EXISTS (
  SELECT 1 FROM "team_chats" t
  WHERE t."user_id" = m."user_id" AND t."organisation_id" = m."organisation_id"
);
