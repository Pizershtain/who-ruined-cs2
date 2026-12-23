CREATE TABLE "MatchImportSource" (
    "matchId" TEXT NOT NULL REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "provider" TEXT NOT NULL,
    "externalMatchId" TEXT,
    "startedAt" TIMESTAMP(3),
    PRIMARY KEY ("matchId", "provider")
);
