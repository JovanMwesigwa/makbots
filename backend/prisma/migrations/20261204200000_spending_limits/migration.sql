-- CreateEnum
CREATE TYPE "WalletPaymentStatus" AS ENUM ('PENDING', 'SENT');

-- CreateTable
CREATE TABLE "spending_limits" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "per_payment" TEXT,
    "daily" TEXT,
    "monthly" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "spending_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_payments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "chain" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "decimals" INTEGER NOT NULL,
    "units" DECIMAL(78,0) NOT NULL,
    "to" TEXT NOT NULL,
    "tx_hash" TEXT,
    "status" "WalletPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "spending_limits_agent_id_idx" ON "spending_limits"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "spending_limits_user_id_agent_id_provider_key" ON "spending_limits"("user_id", "agent_id", "provider");

-- CreateIndex
CREATE INDEX "wallet_payments_user_id_agent_id_provider_created_at_idx" ON "wallet_payments"("user_id", "agent_id", "provider", "created_at");

-- CreateIndex
CREATE INDEX "wallet_payments_agent_id_idx" ON "wallet_payments"("agent_id");

-- AddForeignKey
ALTER TABLE "spending_limits" ADD CONSTRAINT "spending_limits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spending_limits" ADD CONSTRAINT "spending_limits_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_payments" ADD CONSTRAINT "wallet_payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_payments" ADD CONSTRAINT "wallet_payments_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
