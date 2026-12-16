-- Ліміт фігур: клітинка може звільнятися й займатися повторно,
-- тому обмеження «одна клітинка на партію» замінено на порядковий номер ходу.

-- DropIndex
DROP INDEX "Moves_matchId_x_y_z_key";

-- AlterTable: додаємо номер ходу й заповнюємо його для вже збережених партій
ALTER TABLE "Moves" ADD COLUMN "seq" INTEGER;

UPDATE "Moves" AS m
SET "seq" = s.rn
FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "matchId" ORDER BY "createdAt", "id") AS rn
    FROM "Moves"
) AS s
WHERE m."id" = s."id";

ALTER TABLE "Moves" ALTER COLUMN "seq" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Moves_matchId_seq_key" ON "Moves"("matchId", "seq");
