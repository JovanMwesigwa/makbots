-- AlterTable
ALTER TABLE "playbooks" ADD COLUMN     "custom_id" UUID;

-- CreateTable
CREATE TABLE "custom_playbooks" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT,
    "definition" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "custom_playbooks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "custom_playbooks_user_id_organisation_id_idx" ON "custom_playbooks"("user_id", "organisation_id");

-- AddForeignKey
ALTER TABLE "playbooks" ADD CONSTRAINT "playbooks_custom_id_fkey" FOREIGN KEY ("custom_id") REFERENCES "custom_playbooks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_playbooks" ADD CONSTRAINT "custom_playbooks_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_playbooks" ADD CONSTRAINT "custom_playbooks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
