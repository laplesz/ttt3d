'use strict';
// Паролі зберігаємо лише як хеш scrypt із випадковою «сіллю»: scrypt$<сіль>$<хеш>.
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const KEY_LEN = 64;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const [kind, saltB64, hashB64] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// для неіснуючого e-mail теж рахуємо хеш, щоб за часом відповіді не можна було вгадати, чи є акаунт
const DUMMY_HASH = hashPassword('dummy-password');

module.exports = { hashPassword, verifyPassword, DUMMY_HASH };
