-- DropIndex
DROP INDEX "team_chats_user_id_organisation_id_key";

-- CreateIndex
CREATE INDEX "team_chats_user_id_organisation_id_idx" ON "team_chats"("user_id", "organisation_id");
