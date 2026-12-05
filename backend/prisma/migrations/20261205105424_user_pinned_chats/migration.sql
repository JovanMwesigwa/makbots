-- AlterTable
ALTER TABLE "users" ADD COLUMN     "pinned_chats" UUID[] DEFAULT ARRAY[]::UUID[];
