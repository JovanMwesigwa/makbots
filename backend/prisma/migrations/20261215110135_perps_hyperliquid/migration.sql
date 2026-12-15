-- CreateTable
CREATE TABLE "hyperliquid_agents" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "account" TEXT NOT NULL,
    "agent_address" TEXT NOT NULL,
    "encrypted_key" TEXT NOT NULL,
    "valid_until" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hyperliquid_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perps_rules" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "venue" TEXT NOT NULL,
    "markets" TEXT[],
    "sides" TEXT NOT NULL,
    "margin_mode" TEXT NOT NULL,
    "max_leverage" INTEGER NOT NULL,
    "max_position_usd" TEXT NOT NULL,
    "max_total_usd" TEXT NOT NULL,
    "max_open_positions" INTEGER NOT NULL,
    "daily_loss_usd" TEXT NOT NULL,
    "require_stop_loss" BOOLEAN NOT NULL,
    "max_loss_per_trade_usd" TEXT,
    "strategy" TEXT,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "perps_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perps_positions" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID,
    "conversation_id" UUID,
    "venue" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "warned_at" TIMESTAMPTZ(3),

    CONSTRAINT "perps_positions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hyperliquid_agents_user_id_key" ON "hyperliquid_agents"("user_id");

-- CreateIndex
CREATE INDEX "perps_rules_agent_id_idx" ON "perps_rules"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "perps_rules_user_id_agent_id_venue_key" ON "perps_rules"("user_id", "agent_id", "venue");

-- CreateIndex
CREATE INDEX "perps_positions_user_id_venue_status_idx" ON "perps_positions"("user_id", "venue", "status");

-- AddForeignKey
ALTER TABLE "hyperliquid_agents" ADD CONSTRAINT "hyperliquid_agents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_rules" ADD CONSTRAINT "perps_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_rules" ADD CONSTRAINT "perps_rules_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_positions" ADD CONSTRAINT "perps_positions_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_positions" ADD CONSTRAINT "perps_positions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_positions" ADD CONSTRAINT "perps_positions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perps_positions" ADD CONSTRAINT "perps_positions_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
