-- CreateEnum
CREATE TYPE "Onboarding" AS ENUM ('CONNECT_AI', 'CHOOSE_MODEL', 'MEET_TEAM', 'WALLET');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "onboarding" "Onboarding";
