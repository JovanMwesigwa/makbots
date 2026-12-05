-- DropIndex
DROP INDEX "agents_organisation_id_idx";

-- CreateIndex
CREATE UNIQUE INDEX "agents_organisation_id_name_key" ON "agents"("organisation_id", "name");

