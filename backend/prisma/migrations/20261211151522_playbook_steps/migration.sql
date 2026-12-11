/*
  Warnings:

  - You are about to drop the column `follow_up` on the `playbooks` table. All the data in the column will be lost.
  - You are about to drop the column `send_to` on the `playbooks` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "playbooks" DROP COLUMN "follow_up",
DROP COLUMN "send_to",
ADD COLUMN     "steps" JSONB NOT NULL DEFAULT '[]';
