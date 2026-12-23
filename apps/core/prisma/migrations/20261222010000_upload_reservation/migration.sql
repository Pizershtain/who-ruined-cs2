CREATE TABLE "UploadReservation" (
    "id" TEXT PRIMARY KEY,
    "bytes" BIGINT NOT NULL CHECK ("bytes" > 0),
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "UploadReservation_expiresAt_idx" ON "UploadReservation"("expiresAt");
