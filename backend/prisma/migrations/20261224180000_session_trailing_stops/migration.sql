-- Trailing stops: the gap a trade's stop follows the price at.
ALTER TABLE "session_trades" ADD COLUMN "trail_gap" TEXT;
