CREATE TABLE "AuthFaceitLink" (
  "userId" UUID PRIMARY KEY REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" UUID NOT NULL,
  "playerId" UUID NOT NULL UNIQUE,
  "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "data" JSONB,
  "status" TEXT NOT NULL,
  "refreshAt" TIMESTAMP(3)
);
CREATE TABLE "AuthFaceitFlow" (
  "digest" CHAR(64) PRIMARY KEY,
  "proofDigest" CHAR(64) NOT NULL,
  "origin" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "revision" UUID,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "claimedAt" TIMESTAMP(3),
  "playerId" UUID
);
CREATE INDEX "AuthFaceitFlow_expiresAt_idx" ON "AuthFaceitFlow"("expiresAt");
CREATE INDEX "AuthFaceitFlow_userId_idx" ON "AuthFaceitFlow"("userId");
