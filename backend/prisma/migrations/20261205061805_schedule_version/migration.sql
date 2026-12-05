-- DropIndex
DROP INDEX "schedules_paused_next_run_at_idx";

-- AlterTable
ALTER TABLE "schedules" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;
