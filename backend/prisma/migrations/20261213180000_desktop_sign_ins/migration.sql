-- CreateTable
CREATE TABLE "desktop_sign_ins" (
    "id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "desktop_sign_ins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "desktop_sign_ins_code_hash_key" ON "desktop_sign_ins"("code_hash");

-- CreateIndex
CREATE INDEX "desktop_sign_ins_expires_at_idx" ON "desktop_sign_ins"("expires_at");

-- AddForeignKey
ALTER TABLE "desktop_sign_ins" ADD CONSTRAINT "desktop_sign_ins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
