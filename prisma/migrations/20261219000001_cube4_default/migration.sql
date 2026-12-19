-- Нові партії за замовчуванням — у режимі cube4.
-- (окрема міграція: нове значення enum можна використати лише після того, як його додано)

-- AlterTable
ALTER TABLE "Matches" ALTER COLUMN "mode" SET DEFAULT 'cube4';
