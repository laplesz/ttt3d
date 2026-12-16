-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('Waiting', 'Active', 'Finished', 'Canceled');

-- CreateEnum
CREATE TYPE "Symbol" AS ENUM ('X', 'O');

-- CreateTable
CREATE TABLE "Players" (
    "id" UUID NOT NULL,
    "googleId" VARCHAR(64) NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "rating" INTEGER NOT NULL DEFAULT 1000,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Matches" (
    "id" UUID NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'Waiting',
    "winnerId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchPlayers" (
    "matchId" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "symbol" "Symbol" NOT NULL,

    CONSTRAINT "MatchPlayers_pkey" PRIMARY KEY ("matchId","playerId")
);

-- CreateTable
CREATE TABLE "Moves" (
    "id" UUID NOT NULL,
    "matchId" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "z" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Moves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Players_googleId_key" ON "Players"("googleId");

-- CreateIndex
CREATE INDEX "Matches_status_idx" ON "Matches"("status");

-- CreateIndex
CREATE INDEX "MatchPlayers_playerId_idx" ON "MatchPlayers"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchPlayers_matchId_symbol_key" ON "MatchPlayers"("matchId", "symbol");

-- CreateIndex
CREATE INDEX "Moves_matchId_idx" ON "Moves"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "Moves_matchId_x_y_z_key" ON "Moves"("matchId", "x", "y", "z");

-- AddForeignKey
ALTER TABLE "Matches" ADD CONSTRAINT "Matches_winnerId_fkey" FOREIGN KEY ("winnerId") REFERENCES "Players"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchPlayers" ADD CONSTRAINT "MatchPlayers_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchPlayers" ADD CONSTRAINT "MatchPlayers_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Moves" ADD CONSTRAINT "Moves_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Moves" ADD CONSTRAINT "Moves_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
