-- CreateEnum
CREATE TYPE "ApprovalMode" AS ENUM ('ASK', 'ALWAYS_ALLOW');

-- AlterTable
ALTER TABLE "tool_approvals" ADD COLUMN     "auto_approved" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "approval_preferences" (
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "mode" "ApprovalMode" NOT NULL DEFAULT 'ASK',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_preferences_pkey" PRIMARY KEY ("user_id","agent_id")
);

-- CreateIndex
CREATE INDEX "approval_preferences_agent_id_idx" ON "approval_preferences"("agent_id");

-- AddForeignKey
ALTER TABLE "approval_preferences" ADD CONSTRAINT "approval_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_preferences" ADD CONSTRAINT "approval_preferences_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

