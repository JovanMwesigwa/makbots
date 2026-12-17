-- Trading playbooks: "inform" mode reads markets and tells the user, and
-- never trades (practice trades on paper, live with real money).
ALTER TYPE "PlaybookMode" ADD VALUE 'INFORM';
