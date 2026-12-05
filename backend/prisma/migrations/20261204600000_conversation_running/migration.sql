-- A background run is going for the conversation (see Conversation.runningSince).
ALTER TABLE "conversations" ADD COLUMN "running_since" TIMESTAMPTZ(3);
