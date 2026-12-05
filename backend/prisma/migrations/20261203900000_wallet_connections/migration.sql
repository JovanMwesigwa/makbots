-- AlterTable
ALTER TABLE "connections" ALTER COLUMN "encrypted_refresh_token" DROP NOT NULL,
ADD COLUMN     "external_id" TEXT;
