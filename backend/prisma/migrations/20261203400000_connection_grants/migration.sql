-- CreateTable
CREATE TABLE "connection_grants" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "integration" TEXT NOT NULL,
    "tools" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "connection_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "connection_grants_agent_id_idx" ON "connection_grants"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "connection_grants_connection_id_agent_id_integration_key" ON "connection_grants"("connection_id", "agent_id", "integration");

-- AddForeignKey
ALTER TABLE "connection_grants" ADD CONSTRAINT "connection_grants_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connection_grants" ADD CONSTRAINT "connection_grants_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

