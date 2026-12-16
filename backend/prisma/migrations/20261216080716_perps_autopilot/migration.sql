-- AlterTable
ALTER TABLE "perps_rules" ADD COLUMN     "autonomy" TEXT NOT NULL DEFAULT 'autopilot';

-- CreateTable
CREATE TABLE "perps_strategies" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "conversation_id" UUID,
    "venue" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "trigger_price" TEXT NOT NULL,
    "size_usd" TEXT NOT NULL,
    "leverage" INTEGER NOT NULL,
    "take_profit" TEXT,
    "stop_loss" TEXT,
    "trail_percent" DOUBLE PRECISION,
    "paper" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'active',
    "expires_at" TIMESTAMPTZ(3),
    "fired_at" TIMESTAMPTZ(3),
    "entry_price" TEXT,
    "size" TEXT,
    "peak_price" TEXT,
    "current_stop" TEXT,
    "exit_price" TEXT,
    "pnl_usd" TEXT,
    "note" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "perps_strategies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "perps_strategies_status_idx" ON "perps_strategies"("status");

-- CreateIndex
CREATE INDEX "perps_strategies_user_id_venue_status_idx" ON "perps_strategies"("user_id", "venue", "status");

-- CreateIndex
CREATE INDEX "perps_strategies_agent_id_idx" ON "perps_strategies"("agent_id");

-- AddForeignKey
ALTER TABLE "perps_strategies" ADD CONSTRAINT "perps_strategies_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_strategies" ADD CONSTRAINT "perps_strategies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_strategies" ADD CONSTRAINT "perps_strategies_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_strategies" ADD CONSTRAINT "perps_strategies_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
