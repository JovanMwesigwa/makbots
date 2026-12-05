-- CreateTable
CREATE TABLE "telegram_bots" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "bot_id" TEXT NOT NULL,
    "bot_username" TEXT NOT NULL,
    "encrypted_token" TEXT NOT NULL,
    "webhook_secret" TEXT NOT NULL,
    "pair_code" TEXT,
    "chat_id" TEXT,
    "paired_name" TEXT,
    "time_zone" TEXT NOT NULL,
    "last_update_id" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "telegram_bots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "telegram_bots_conversation_id_key" ON "telegram_bots"("conversation_id");

-- CreateIndex
CREATE UNIQUE INDEX "telegram_bots_bot_id_key" ON "telegram_bots"("bot_id");

-- CreateIndex
CREATE INDEX "telegram_bots_agent_id_idx" ON "telegram_bots"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "telegram_bots_user_id_organisation_id_key" ON "telegram_bots"("user_id", "organisation_id");

-- AddForeignKey
ALTER TABLE "telegram_bots" ADD CONSTRAINT "telegram_bots_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_bots" ADD CONSTRAINT "telegram_bots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_bots" ADD CONSTRAINT "telegram_bots_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
