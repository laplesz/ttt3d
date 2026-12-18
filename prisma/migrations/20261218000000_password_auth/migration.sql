-- Реєстрація з e-mail і паролем: Google-акаунт стає необов'язковим, e-mail — унікальним.

-- AlterTable
ALTER TABLE "Players" ALTER COLUMN "googleId" DROP NOT NULL;
ALTER TABLE "Players" ADD COLUMN "passwordHash" VARCHAR(255);

-- e-mail порівнюємо без урахування регістру, тому зберігаємо малими літерами
UPDATE "Players" SET "email" = LOWER("email");

-- CreateIndex
CREATE UNIQUE INDEX "Players_email_key" ON "Players"("email");
