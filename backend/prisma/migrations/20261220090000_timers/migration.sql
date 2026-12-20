-- CreateTable
CREATE TABLE "timers" (
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "claimed_until" TIMESTAMPTZ(3),

    CONSTRAINT "timers_pkey" PRIMARY KEY ("kind","key")
);

-- CreateIndex
CREATE INDEX "timers_due_at_idx" ON "timers"("due_at");
