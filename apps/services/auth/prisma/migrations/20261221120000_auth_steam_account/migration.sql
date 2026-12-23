ALTER TABLE "AuthPlayerLink" ADD COLUMN "avatarUrl" VARCHAR(256);
ALTER TABLE "AuthSteamFlow" ADD COLUMN "nickname" VARCHAR(80), ADD COLUMN "avatarUrl" VARCHAR(256);
ALTER TABLE "AuthSession" ADD COLUMN "steamVerifiedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "AuthExternalIdentity_one_steam_per_user"
    ON "AuthExternalIdentity" ("userId") WHERE "provider" = 'steam';
