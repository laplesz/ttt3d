'use strict';
// Налаштування з .env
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
    // memory — без бази, все в пам'яті
    storage: env.STORAGE || (env.DATABASE_URL ? 'postgres' : 'memory'),
    databaseUrl: env.DATABASE_URL || '',
    sessionSecret: env.SESSION_SECRET || 'dev-secret-change-me',
    sessionTtlHours: int(env.SESSION_TTL_HOURS, 24 * 7),
    google: {
      clientId: env.GOOGLE_CLIENT_ID || '',
      clientSecret: env.GOOGLE_CLIENT_SECRET || '',
    },
    devLogin: bool(env.DEV_LOGIN, false),
    mail: {
      brevoApiKey: env.BREVO_API_KEY || '',
      from: env.MAIL_FROM || '',
      fromName: env.MAIL_FROM_NAME || 'Хрестики-нулики у кубі',
    },
    // скільки спроб входу / реєстрації з одного IP за 10 хвилин
    authRateLimit: int(env.AUTH_RATE_LIMIT, 20),
    // за проксі (Render, nginx) справжній IP клієнта береться із заголовка X-Forwarded-For
    trustProxy: bool(env.TRUST_PROXY, false),
    // скільки чекати відповіді від Google і Brevo
    externalTimeoutMs: int(env.EXTERNAL_TIMEOUT_MS, 10000),
    reconnectGraceMs: int(env.RECONNECT_GRACE_MS, 15000),
    // не вмикати: з цим правилом другий гравець завжди виграє (перевірено перебором)
    forbidCenterFirstMove: bool(env.FORBID_CENTER_FIRST_MOVE, false),
    maxPieces: int(env.MAX_PIECES, 3),
    moveLimit: int(env.MOVE_LIMIT, 60),
    eloK: int(env.ELO_K, 32),
    turnTimeMs: int(env.TURN_TIME_MS, 30000),
    secureCookies: bool(env.SECURE_COOKIES, (env.PUBLIC_URL || '').startsWith('https://')),
  };
}

module.exports = { load };
