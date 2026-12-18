-- Підтвердження пошти кодом. Усі, хто зареєструвався раніше, вважаються підтвердженими.

-- AlterTable
ALTER TABLE "Players" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN "verifyAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "verifyCodeHash" VARCHAR(64),
ADD COLUMN "verifyExpiresAt" TIMESTAMP(3),
ADD COLUMN "verifySentAt" TIMESTAMP(3);

UPDATE "Players" SET "emailVerifiedAt" = CURRENT_TIMESTAMP;
