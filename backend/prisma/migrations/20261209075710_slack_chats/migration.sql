-- CreateTable
CREATE TABLE "slack_chats" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "encrypted_app_token" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "bot_user_id" TEXT NOT NULL,
    "bot_name" TEXT NOT NULL,
    "pair_code" TEXT,
    "paired_user_id" TEXT,
    "paired_name" TEXT,
    "time_zone" TEXT NOT NULL,
    "reply_channel" TEXT,
    "reply_thread" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "slack_chats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "slack_chats_user_id_key" ON "slack_chats"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "slack_chats_conversation_id_key" ON "slack_chats"("conversation_id");

-- CreateIndex
CREATE INDEX "slack_chats_agent_id_idx" ON "slack_chats"("agent_id");

-- CreateIndex
CREATE INDEX "slack_chats_organisation_id_idx" ON "slack_chats"("organisation_id");

-- AddForeignKey
ALTER TABLE "slack_chats" ADD CONSTRAINT "slack_chats_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "slack_chats" ADD CONSTRAINT "slack_chats_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "slack_chats" ADD CONSTRAINT "slack_chats_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
