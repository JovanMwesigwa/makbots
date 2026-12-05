-- One limit per agent: the most it may send in a payment.
DROP TABLE "wallet_payments";
DROP TYPE "WalletPaymentStatus";

ALTER TABLE "spending_limits" RENAME COLUMN "per_payment" TO "amount";
DELETE FROM "spending_limits" WHERE "amount" IS NULL;
ALTER TABLE "spending_limits" ALTER COLUMN "amount" SET NOT NULL;
ALTER TABLE "spending_limits" DROP COLUMN "daily";
ALTER TABLE "spending_limits" DROP COLUMN "monthly";
