-- Which character an agent looks like, kept when it's renamed.
ALTER TABLE "agents" ADD COLUMN "avatar" TEXT;

-- Agents named after a character (the defaults) keep looking like it.
UPDATE "agents"
SET "avatar" = lower("name")
WHERE lower("name") IN ('mak', 'riko', 'lilo', 'tuki', 'lumi', 'koko', 'momo', 'nori', 'boki', 'pipi', 'tiko', 'miko');
