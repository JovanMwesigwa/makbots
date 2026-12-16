-- CreateTable
CREATE TABLE "polymarket_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "signer" TEXT NOT NULL,
    "deposit_wallet" TEXT,
    "encrypted_builder" TEXT NOT NULL,
    "key_hint" TEXT NOT NULL,
    "encrypted_clob" TEXT,
    "approved_at" TIMESTAMPTZ(3),
    "bridge_address" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "polymarket_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prediction_rules" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "venue" TEXT NOT NULL,
    "max_bet_usd" TEXT NOT NULL,
    "max_daily_usd" TEXT NOT NULL,
    "max_open_usd" TEXT NOT NULL,
    "autonomy" TEXT NOT NULL DEFAULT 'autopilot',
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "prediction_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "polymarket_accounts_user_id_key" ON "polymarket_accounts"("user_id");

-- CreateIndex
CREATE INDEX "prediction_rules_agent_id_idx" ON "prediction_rules"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "prediction_rules_user_id_agent_id_venue_key" ON "prediction_rules"("user_id", "agent_id", "venue");

-- AddForeignKey
ALTER TABLE "polymarket_accounts" ADD CONSTRAINT "polymarket_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_rules" ADD CONSTRAINT "prediction_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_rules" ADD CONSTRAINT "prediction_rules_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
