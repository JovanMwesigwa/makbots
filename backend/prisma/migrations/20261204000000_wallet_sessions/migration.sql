-- CreateEnum
CREATE TYPE "WalletSessionStatus" AS ENUM ('PENDING', 'ACTIVE', 'REVOKED');

-- CreateTable
CREATE TABLE "wallet_sessions" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "key_address" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "encrypted_key" TEXT,
    "session" JSONB NOT NULL,
    "daily_limit" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "WalletSessionStatus" NOT NULL DEFAULT 'PENDING',
    "grant_tx" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "wallet_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wallet_sessions_agent_id_idx" ON "wallet_sessions"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_sessions_connection_id_agent_id_key" ON "wallet_sessions"("connection_id", "agent_id");

-- AddForeignKey
ALTER TABLE "wallet_sessions" ADD CONSTRAINT "wallet_sessions_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_sessions" ADD CONSTRAINT "wallet_sessions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
