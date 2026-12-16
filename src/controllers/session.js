'use strict';
/**
 * Сесія користувача — підписаний токен у cookie `ttt_session`.
 * Формат: base64url(JSON {pid, exp}) + "." + base64url(HMAC-SHA256).
 * Сервер не зберігає сесії: достатньо перевірити підпис і термін дії.
 */
const crypto = require('node:crypto');

const COOKIE_NAME = 'ttt_session';

function b64(buf) {
  return Buffer.from(buf).toString('base64url');
}

function sign(payload, secret) {
  return b64(crypto.createHmac('sha256', secret).update(payload).digest());
}

function createToken(playerId, secret, ttlHours) {
  const body = b64(JSON.stringify({ pid: playerId, exp: Date.now() + ttlHours * 3600 * 1000 }));
  return `${body}.${sign(body, secret)}`;
}

/** @returns {string|null} playerId або null, якщо токен підроблений чи прострочений */
function verifyToken(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = sign(body, secret);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const { pid, exp } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof pid !== 'string' || typeof exp !== 'number' || exp < Date.now()) return null;
    return pid;
  } catch {
    return null;
  }
}

/** Розбирає заголовок Cookie (для WebSocket-рукостискання, де немає cookie-parser). */
function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

module.exports = { COOKIE_NAME, createToken, verifyToken, parseCookies };
