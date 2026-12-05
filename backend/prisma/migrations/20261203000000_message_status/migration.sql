-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('STREAMING', 'DONE', 'STOPPED', 'FAILED');

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "error" TEXT,
ADD COLUMN     "status" "MessageStatus" NOT NULL DEFAULT 'DONE',
ADD COLUMN     "stop_requested_at" TIMESTAMPTZ(3);

