ALTER TABLE "AuthSteamFlow" ADD COLUMN "recovery" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "AuthSteamFlow_userId_recovery_idx" ON "AuthSteamFlow"("userId", "recovery");
