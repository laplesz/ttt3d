-- Поле 4x4x4: новий режим гри. Старі режими лишаються в enum, щоб не ламати історію партій.

-- AlterEnum
ALTER TYPE "GameMode" ADD VALUE 'cube4';
