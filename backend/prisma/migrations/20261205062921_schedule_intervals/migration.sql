-- Hourly schedules become intervals ("every N hours" as minutes), their runs
-- counted from when they were last changed; then the old column goes.
ALTER TABLE "schedules" ADD COLUMN "every_minutes" INTEGER;

UPDATE "schedules"
SET "repeat" = 'interval',
    "every_minutes" = "every_hours" * 60,
    "run_at" = "updated_at"
WHERE "repeat" = 'hourly';

ALTER TABLE "schedules" DROP COLUMN "every_hours";
