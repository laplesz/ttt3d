'use strict';
/**
 * Пакет «Локалізація та конфіги (Global)».
 * Усі налаштування читаються зі змінних середовища (файл .env).
 */
require('dotenv').config({ quiet: true });

function bool(value, def) {
  if (value === undefined || value === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, def) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : def;
}

function load(env = process.env) {
  const port = int(env.PORT, 3000);
  return {
    port,
    host: env.HOST || '0.0.0.0',
    publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
    /** postgres — PostgreSQL через Prisma; memory — дані в пам'яті (демо/тести). */
    storage: env.STORAGE || (env.DATABASE_URL ? 'postgres' : 'memory'),
    databaseUrl: env.DATABASE_URL || '',
    sessionSecret: env.SESSION_SECRET || 'dev-secret-change-me',
    sessionTtlHours: int(env.SESSION_TTL_HOURS, 24 * 7),
    google: {
      clientId: env.GOOGLE_CLIENT_ID || '',
      clientSecret: env.GOOGLE_CLIENT_SECRET || '',
    },
    /** Спрощений вхід без Google (лише для розробки та демонстрації). */
    devLogin: bool(env.DEV_LOGIN, false),
    /** Скільки мілісекунд чекати повернення гравця після розриву з'єднання. */
    reconnectGraceMs: int(env.RECONNECT_GRACE_MS, 15000),
    /**
     * Заборона ходу в центр (1,1,1) першим ходом. За замовчуванням вимкнено: перебір дерева гри
     * показав, що на полі 3x3x3 без ліміту фігур це правило дає вимушений виграш другому гравцю.
     */
    forbidCenterFirstMove: bool(env.FORBID_CENTER_FIRST_MOVE, false),
    /** Ліміт фігур одного гравця на полі (0 — класичні правила без ліміту). */
    maxPieces: int(env.MAX_PIECES, 3),
    /** Кількість ходів, після якої партія без переможця завершується нічиєю (0 — без ліміту). */
    moveLimit: int(env.MOVE_LIMIT, 60),
    eloK: int(env.ELO_K, 32),
    /** Час на один хід (мс). Не встиг — технічна поразка. 0 — без таймера. */
    turnTimeMs: int(env.TURN_TIME_MS, 30000),
    secureCookies: bool(env.SECURE_COOKIES, (env.PUBLIC_URL || '').startsWith('https://')),
  };
}

module.exports = { load };
