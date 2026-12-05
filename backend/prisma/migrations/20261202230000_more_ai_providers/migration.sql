-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AiProvider" ADD VALUE 'MISTRAL';
ALTER TYPE "AiProvider" ADD VALUE 'XAI';
ALTER TYPE "AiProvider" ADD VALUE 'DEEPSEEK';
ALTER TYPE "AiProvider" ADD VALUE 'GROQ';
ALTER TYPE "AiProvider" ADD VALUE 'OPENROUTER';
ALTER TYPE "AiProvider" ADD VALUE 'TOGETHER';
ALTER TYPE "AiProvider" ADD VALUE 'CEREBRAS';

