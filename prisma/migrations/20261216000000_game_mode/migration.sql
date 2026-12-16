-- Режими гри: кожна партія запам'ятовує, за якими правилами її зіграно.
-- Наявним партіям ставимо основний режим «Три фігури» (pieces3).

-- CreateEnum
CREATE TYPE "GameMode" AS ENUM ('pieces3', 'classic');

-- AlterTable
ALTER TABLE "Matches" ADD COLUMN "mode" "GameMode" NOT NULL DEFAULT 'pieces3';
