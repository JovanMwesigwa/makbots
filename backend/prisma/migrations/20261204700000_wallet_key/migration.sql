-- One key for the wallet, which every agent acts through, instead of one per
-- agent. The agents' keys are destroyed: only makbots held them, so nobody can
-- sign with them again (on-chain they lapse at their expiry). The user sets up
-- the wallet's key once, with their passkey.
DELETE FROM "wallet_sessions";

ALTER TABLE "wallet_sessions" DROP CONSTRAINT "wallet_sessions_agent_id_fkey";
DROP INDEX "wallet_sessions_connection_id_agent_id_key";
DROP INDEX "wallet_sessions_agent_id_idx";
ALTER TABLE "wallet_sessions" DROP COLUMN "agent_id";

CREATE INDEX "wallet_sessions_connection_id_idx" ON "wallet_sessions"("connection_id");
