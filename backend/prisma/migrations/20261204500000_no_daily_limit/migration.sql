-- One limit: the spending limit, per payment. Agents' keys no longer carry a daily one.
ALTER TABLE "wallet_sessions" DROP COLUMN "daily_limit";
