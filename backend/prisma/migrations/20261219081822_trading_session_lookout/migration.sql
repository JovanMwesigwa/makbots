-- AlterTable
ALTER TABLE "trading_sessions" ADD COLUMN     "scouted_at" TIMESTAMPTZ(3),
ADD COLUMN     "spotted" JSONB NOT NULL DEFAULT '{}';
