-- CreateTable
CREATE TABLE "trading_sessions" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "mode" TEXT NOT NULL,
    "venue" TEXT NOT NULL DEFAULT 'hyperliquid',
    "budget_usd" TEXT NOT NULL,
    "rules" JSONB NOT NULL,
    "roles" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "end_reason" TEXT,
    "round_minutes" INTEGER NOT NULL,
    "time_zone" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "next_round_at" TIMESTAMPTZ(3) NOT NULL,
    "rounds" INTEGER NOT NULL DEFAULT 0,
    "last_tick_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "result" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trading_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_trades" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "agent_id" UUID,
    "market" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "size" TEXT NOT NULL,
    "entry_price" TEXT NOT NULL,
    "leverage" INTEGER NOT NULL,
    "margin_usd" TEXT NOT NULL,
    "stop_loss" TEXT NOT NULL,
    "take_profit" TEXT,
    "fees_usd" TEXT NOT NULL DEFAULT '0',
    "reason" TEXT,
    "exit_price" TEXT,
    "pnl_usd" TEXT,
    "closed_by" TEXT,
    "close_reason" TEXT,
    "position_id" UUID,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "session_trades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_snapshots" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "equity_usd" TEXT NOT NULL,

    CONSTRAINT "session_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trading_sessions_conversation_id_status_idx" ON "trading_sessions"("conversation_id", "status");

-- CreateIndex
CREATE INDEX "trading_sessions_status_idx" ON "trading_sessions"("status");

-- CreateIndex
CREATE INDEX "session_trades_session_id_status_idx" ON "session_trades"("session_id", "status");

-- CreateIndex
CREATE INDEX "session_snapshots_session_id_at_idx" ON "session_snapshots"("session_id", "at");

-- AddForeignKey
ALTER TABLE "trading_sessions" ADD CONSTRAINT "trading_sessions_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading_sessions" ADD CONSTRAINT "trading_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading_sessions" ADD CONSTRAINT "trading_sessions_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_trades" ADD CONSTRAINT "session_trades_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "trading_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_snapshots" ADD CONSTRAINT "session_snapshots_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "trading_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
