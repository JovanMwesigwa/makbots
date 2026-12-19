-- AlterTable
ALTER TABLE "trading_sessions" ADD COLUMN     "briefs" JSONB NOT NULL DEFAULT '{}';
