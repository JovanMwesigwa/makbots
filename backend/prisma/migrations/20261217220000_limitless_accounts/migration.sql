-- The user's Limitless account for live bets (a partner profile their Privy wallet owns).
CREATE TABLE "limitless_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "profile_id" INTEGER NOT NULL,
    "account" TEXT NOT NULL,
    "approved" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "limitless_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "limitless_accounts_user_id_key" ON "limitless_accounts"("user_id");

ALTER TABLE "limitless_accounts" ADD CONSTRAINT "limitless_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
