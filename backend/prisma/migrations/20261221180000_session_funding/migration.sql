-- A live session waiting for its USDC (the deposit to Hyperliquid) before it trades.
ALTER TABLE "trading_sessions" ADD COLUMN "funding" JSONB;
