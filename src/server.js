'use strict';
/** Точка входу: `npm start`. */
const { load } = require('./config/config');
const { createApp } = require('./app');

async function main() {
  const config = load();
  if (config.sessionSecret === 'dev-secret-change-me') {
    console.warn('[УВАГА] SESSION_SECRET не задано — використовується тестовий ключ. Не робіть так на сервері!');
  }
  const ctx = createApp(config);

  if (config.storage === 'postgres') {
    const stale = await ctx.repos.matchRepository.cancelStale();
    if (stale) console.info(`Скасовано незавершених партій після попереднього запуску: ${stale}`);
  }

  ctx.server.listen(config.port, config.host, () => {
    console.info(`3D Хрестики-нулики запущено: ${config.publicUrl}`);
    console.info(`Сховище: ${config.storage}; Google OAuth: ${config.google.clientId ? 'увімкнено' : 'не налаштовано'}; DEV_LOGIN: ${config.devLogin}`);
  });

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.info(`Отримано ${signal}, зупинка сервера...`);
    try { await ctx.close(); } finally { process.exit(0); }
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

main().catch((err) => {
  console.error('Не вдалося запустити сервер:', err);
  process.exit(1);
});
