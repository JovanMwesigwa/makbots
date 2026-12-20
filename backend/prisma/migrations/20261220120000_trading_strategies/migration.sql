-- CreateTable
CREATE TABLE "trading_strategies" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT,
    "budget_usd" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "rules" JSONB NOT NULL,
    "briefs" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trading_strategies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trading_strategies_user_id_organisation_id_idx" ON "trading_strategies"("user_id", "organisation_id");

-- AddForeignKey
ALTER TABLE "trading_strategies" ADD CONSTRAINT "trading_strategies_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading_strategies" ADD CONSTRAINT "trading_strategies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
