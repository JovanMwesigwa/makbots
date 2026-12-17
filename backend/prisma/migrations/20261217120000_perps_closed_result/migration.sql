-- How a perps position closed and its result, for the Closed list.
ALTER TABLE "perps_positions"
  ADD COLUMN "closed_by" TEXT,
  ADD COLUMN "entry_price" TEXT,
  ADD COLUMN "exit_price" TEXT,
  ADD COLUMN "size" TEXT,
  ADD COLUMN "pnl_usd" TEXT,
  ADD COLUMN "fees_usd" TEXT,
  ADD COLUMN "funding_usd" TEXT;
