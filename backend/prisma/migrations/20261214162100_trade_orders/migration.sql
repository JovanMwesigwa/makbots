-- CreateEnum
CREATE TYPE "TradeOrderStatus" AS ENUM ('OPEN', 'FILLED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "trade_orders" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID,
    "conversation_id" UUID,
    "provider" TEXT NOT NULL,
    "chain" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "TradeOrderStatus" NOT NULL DEFAULT 'OPEN',
    "sell_token" TEXT NOT NULL,
    "sell_symbol" TEXT NOT NULL,
    "sell_decimals" INTEGER NOT NULL,
    "sell_amount" TEXT NOT NULL,
    "buy_token" TEXT NOT NULL,
    "buy_symbol" TEXT NOT NULL,
    "buy_decimals" INTEGER NOT NULL,
    "buy_amount" TEXT NOT NULL,
    "sold_amount" TEXT,
    "bought_amount" TEXT,
    "link" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trade_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trade_orders_user_id_organisation_id_created_at_idx" ON "trade_orders"("user_id", "organisation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "trade_orders_provider_chain_external_id_key" ON "trade_orders"("provider", "chain", "external_id");

-- AddForeignKey
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_orders" ADD CONSTRAINT "trade_orders_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
