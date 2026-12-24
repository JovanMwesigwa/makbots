-- The first group chat's name: "Team Trading" (was "Team talk"). Existing chats keep theirs.
ALTER TABLE "team_chats" ALTER COLUMN "name" SET DEFAULT 'Team Trading';
