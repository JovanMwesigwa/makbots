-- CreateTable
CREATE TABLE "prediction_positions" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "conversation_id" UUID,
    "venue" TEXT NOT NULL,
    "market_id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "slug" TEXT,
    "outcome" TEXT NOT NULL,
    "token_id" TEXT NOT NULL,
    "paper" BOOLEAN NOT NULL DEFAULT true,
    "shares" TEXT NOT NULL,
    "avg_price" TEXT NOT NULL,
    "cost_usd" TEXT NOT NULL,
    "end_date" TIMESTAMPTZ(3),
    "status" TEXT NOT NULL DEFAULT 'open',
    "exit_price" TEXT,
    "proceeds_usd" TEXT,
    "pnl_usd" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "prediction_positions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prediction_positions_status_idx" ON "prediction_positions"("status");

-- CreateIndex
CREATE INDEX "prediction_positions_user_id_venue_status_idx" ON "prediction_positions"("user_id", "venue", "status");

-- CreateIndex
CREATE INDEX "prediction_positions_agent_id_idx" ON "prediction_positions"("agent_id");

-- AddForeignKey
ALTER TABLE "prediction_positions" ADD CONSTRAINT "prediction_positions_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_positions" ADD CONSTRAINT "prediction_positions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_positions" ADD CONSTRAINT "prediction_positions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_positions" ADD CONSTRAINT "prediction_positions_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
