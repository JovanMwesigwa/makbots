-- AlterTable
ALTER TABLE "playbooks" ADD COLUMN     "follow_up" TEXT,
ADD COLUMN     "send_to" TEXT[] DEFAULT ARRAY[]::TEXT[];
