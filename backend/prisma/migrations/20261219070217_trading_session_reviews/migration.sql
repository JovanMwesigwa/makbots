-- AlterTable
ALTER TABLE "session_trades" ADD COLUMN     "alerts" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "trading_sessions" ADD COLUMN     "pending_wakes" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "session_proposals" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "market" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "margin_usd" TEXT NOT NULL,
    "leverage" INTEGER NOT NULL,
    "stop_loss" TEXT,
    "take_profit" TEXT,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewer_id" UUID,
    "review_note" TEXT,
    "trade_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),
    "nudged_at" TIMESTAMPTZ(3),

    CONSTRAINT "session_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_watches" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "market" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "price" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'watching',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "triggered_at" TIMESTAMPTZ(3),

    CONSTRAINT "session_watches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "session_proposals_session_id_status_idx" ON "session_proposals"("session_id", "status");

-- CreateIndex
CREATE INDEX "session_watches_session_id_status_idx" ON "session_watches"("session_id", "status");

-- AddForeignKey
ALTER TABLE "session_proposals" ADD CONSTRAINT "session_proposals_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "trading_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_watches" ADD CONSTRAINT "session_watches_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "trading_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
