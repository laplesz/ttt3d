'use strict';
// Вхід і реєстрація:
//   POST /auth/register, POST /auth/login — e-mail і пароль;
//   /auth/google -> Google -> /auth/google/callback — через Google;
//   POST /auth/dev — просто за іменем, тільки для розробки (DEV_LOGIN=true).
// Після будь-якого входу видаємо cookie сесії.
const crypto = require('node:crypto');
const express = require('express');
const { COOKIE_NAME, createToken, verifyToken } = require('./session');
const { hashPassword, verifyPassword, DUMMY_HASH } = require('./password');
const { rateLimit } = require('./rateLimit');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;
const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const STATE_COOKIE = 'ttt_oauth_state';

class AuthController {
  constructor({ config, playerRepository, mailer, fetchImpl = globalThis.fetch, logger = console }) {
    this.config = config;
    this.players = playerRepository;
    this.mailer = mailer;
    this.fetch = fetchImpl;
    this.log = logger;
    this.limiter = rateLimit({
      windowMs: 10 * 60 * 1000,
      max: config.authRateLimit,
      message: 'Забагато спроб входу. Спробуйте за кілька хвилин.',
    });
  }

  get googleEnabled() {
    return Boolean(this.config.google.clientId && this.config.google.clientSecret);
  }

  get redirectUri() {
    return `${this.config.publicUrl}/auth/google/callback`;
  }

  cookieOptions(maxAgeMs) {
    return { httpOnly: true, sameSite: 'lax', secure: this.config.secureCookies, maxAge: maxAgeMs, path: '/' };
  }

  issueSession(res, player) {
    const token = createToken(player.id, this.config.sessionSecret, this.config.sessionTtlHours);
    res.cookie(COOKIE_NAME, token, this.cookieOptions(this.config.sessionTtlHours * 3600 * 1000));
  }

  async playerFromToken(token) {
    const pid = verifyToken(token, this.config.sessionSecret);
    return pid ? this.players.findById(pid) : null;
  }

  // verified: true — маршрут лише для тих, хто вже підтвердив пошту
  requireAuth({ verified = false } = {}) {
    return async (req, res, next) => {
      try {
        const player = await this.playerFromToken(req.cookies?.[COOKIE_NAME]);
        if (!player) return res.status(401).json({ error: 'UNAUTHORIZED' });
        if (verified && !player.emailVerified) {
          return res.status(403).json({ error: 'EMAIL_NOT_VERIFIED', message: 'Спершу підтвердіть пошту.' });
        }
        req.player = player;
        return next();
      } catch (err) {
        return next(err);
      }
    };
  }

  // новий код: у базу — лише хеш, сам код — у лист
  async sendCode(player) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await this.players.setVerifyCode(player.id, {
      codeHash: sha256(code),
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    });
    try {
      await this.mailer.send({
        to: player.email,
        subject: `Код підтвердження: ${code}`,
        text: `Привіт, ${player.username}!\n\nВаш код для гри «Хрестики-нулики у кубі»: ${code}\nВін дійсний 15 хвилин.\n\nЯкщо ви не реєструвалися — просто проігноруйте цей лист.`,
        html: `<p>Привіт, ${escapeHtml(player.username)}!</p><p>Ваш код для гри «Хрестики-нулики у кубі»:</p><p style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p><p>Він дійсний 15 хвилин. Якщо ви не реєструвалися — просто проігноруйте цей лист.</p>`,
      });
      return true;
    } catch (err) {
      this.log.error?.('Не вдалося надіслати лист:', err.message);
      return false;
    }
  }

  router() {
    const r = express.Router();
    const fail = (res, status, error, message) => res.status(status).json({ error, message });

    /**
     * @openapi
     * /auth/register:
     *   post:
     *     tags: [Вхід]
     *     summary: Реєстрація з e-mail і паролем
     *     description: Після успішної реєстрації одразу ставить cookie сесії.
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             required: [username, email, password]
     *             properties:
     *               username: { type: string, minLength: 2, maxLength: 32, example: Олена }
     *               email: { type: string, example: olena@example.com }
     *               password: { type: string, minLength: 8, example: correct horse }
     *     responses:
     *       201:
     *         description: Зареєстровано
     *         content:
     *           application/json:
     *             schema:
     *               type: object
     *               properties:
     *                 player: { $ref: '#/components/schemas/Player' }
     *       400:
     *         description: Некоректне ім'я, e-mail або короткий пароль
     *         content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } }
     *       409:
     *         description: Такий e-mail уже зареєстровано
     *         content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } }
     *       429: { $ref: '#/components/responses/TooManyRequests' }
     */
    r.post('/register', this.limiter, express.json(), async (req, res, next) => {
      const username = String(req.body?.username || '').trim();
      const email = String(req.body?.email || '')
        .trim()
        .toLowerCase();
      const password = String(req.body?.password || '');
      if (username.length < 2 || username.length > 32) {
        return fail(res, 400, 'BAD_USERNAME', "Ім'я має містити від 2 до 32 символів.");
      }
      if (!EMAIL_RE.test(email) || email.length > 255) {
        return fail(res, 400, 'BAD_EMAIL', 'Схоже, e-mail введено з помилкою.');
      }
      if (password.length < MIN_PASSWORD || password.length > 200) {
        return fail(res, 400, 'WEAK_PASSWORD', `Пароль має бути не коротший за ${MIN_PASSWORD} символів.`);
      }
      try {
        if (await this.players.findByEmail(email)) {
          return fail(res, 409, 'EMAIL_TAKEN', 'Цей e-mail уже зареєстровано. Увійдіть або скористайтеся Google.');
        }
        const player = await this.players.create({ username, email, passwordHash: await hashPassword(password) });
        if (!player)
          return fail(res, 409, 'EMAIL_TAKEN', 'Цей e-mail уже зареєстровано. Увійдіть або скористайтеся Google.');
        this.issueSession(res, player);
        const mailSent = await this.sendCode(player);
        return res.status(201).json({ player: publicPlayer(player), mailSent });
      } catch (err) {
        return next(err);
      }
    });

    /**
     * @openapi
     * /auth/verify:
     *   post:
     *     tags: [Вхід]
     *     summary: Підтвердити пошту кодом з листа
     *     security: [{ session: [] }]
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             required: [code]
     *             properties:
     *               code: { type: string, example: '123456' }
     *     responses:
     *       200: { description: Пошту підтверджено }
     *       400:
     *         description: Неправильний або застарілий код
     *         content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } }
     *       401: { $ref: '#/components/responses/Unauthorized' }
     */
    r.post('/verify', this.limiter, express.json(), this.requireAuth(), async (req, res, next) => {
      try {
        if (req.player.emailVerified) return res.json({ ok: true });
        const v = await this.players.getVerification(req.player.id);
        if (!v.verifyCodeHash || v.verifyExpiresAt < new Date()) {
          return fail(res, 400, 'CODE_EXPIRED', 'Код застарів. Надішліть новий.');
        }
        if (v.verifyAttempts >= MAX_CODE_ATTEMPTS) {
          return fail(res, 400, 'TOO_MANY_ATTEMPTS', 'Забагато невдалих спроб. Надішліть новий код.');
        }
        const code = String(req.body?.code || '').replace(/\s/g, '');
        const ok =
          /^\d{6}$/.test(code) && crypto.timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(v.verifyCodeHash));
        if (!ok) {
          await this.players.addVerifyAttempt(req.player.id);
          const left = MAX_CODE_ATTEMPTS - v.verifyAttempts - 1;
          const msg = left > 0 ? `Неправильний код. Залишилось спроб: ${left}.` : 'Неправильний код. Надішліть новий.';
          return fail(res, 400, 'WRONG_CODE', msg);
        }
        await this.players.markVerified(req.player.id);
        return res.json({ ok: true });
      } catch (err) {
        return next(err);
      }
    });

    /**
     * @openapi
     * /auth/verify/resend:
     *   post:
     *     tags: [Вхід]
     *     summary: Надіслати код підтвердження ще раз
     *     description: Не частіше ніж раз на хвилину.
     *     security: [{ session: [] }]
     *     responses:
     *       200: { description: Лист надіслано }
     *       429: { description: Зарано, зачекайте }
     *       502: { description: Не вдалося надіслати лист }
     */
    r.post('/verify/resend', this.limiter, this.requireAuth(), async (req, res, next) => {
      try {
        if (req.player.emailVerified) return res.json({ ok: true });
        const v = await this.players.getVerification(req.player.id);
        const wait = v.verifySentAt ? RESEND_AFTER_MS - (Date.now() - v.verifySentAt.getTime()) : 0;
        if (wait > 0) {
          const sec = Math.ceil(wait / 1000);
          res.set('Retry-After', String(sec));
          return fail(res, 429, 'TOO_SOON', `Новий код можна надіслати через ${sec} с.`);
        }
        if (!(await this.sendCode(req.player))) {
          return fail(res, 502, 'MAIL_FAILED', 'Не вдалося надіслати лист. Спробуйте пізніше.');
        }
        return res.json({ ok: true });
      } catch (err) {
        return next(err);
      }
    });

    /**
     * @openapi
     * /auth/login:
     *   post:
     *     tags: [Вхід]
     *     summary: Вхід за e-mail і паролем
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             required: [email, password]
     *             properties:
     *               email: { type: string, example: olena@example.com }
     *               password: { type: string, example: correct horse }
     *     responses:
     *       200:
     *         description: Успішно, cookie сесії встановлено
     *         content:
     *           application/json:
     *             schema:
     *               type: object
     *               properties:
     *                 player: { $ref: '#/components/schemas/Player' }
     *       401:
     *         description: Неправильний e-mail або пароль
     *         content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } }
     *       429: { $ref: '#/components/responses/TooManyRequests' }
     */
    r.post('/login', this.limiter, express.json(), async (req, res, next) => {
      const email = String(req.body?.email || '')
        .trim()
        .toLowerCase();
      const password = String(req.body?.password || '');
      try {
        const found = await this.players.findByEmail(email);
        // однакова відповідь і для неіснуючого e-mail, і для неправильного пароля
        const ok = await verifyPassword(password, found?.passwordHash || (await DUMMY_HASH));
        if (!found || !found.passwordHash || !ok) {
          return fail(res, 401, 'BAD_CREDENTIALS', 'Неправильний e-mail або пароль.');
        }
        const player = await this.players.findById(found.id);
        this.issueSession(res, player);
        // пошту ще не підтвердили, а старий код уже не діє — надсилаємо новий
        if (!player.emailVerified) {
          const v = await this.players.getVerification(player.id);
          if (!v.verifyExpiresAt || v.verifyExpiresAt < new Date()) await this.sendCode(player);
        }
        return res.json({ player: publicPlayer(player) });
      } catch (err) {
        return next(err);
      }
    });

    /**
     * @openapi
     * /auth/google:
     *   get:
     *     tags: [Вхід]
     *     summary: Вхід через Google (перенаправляє на сторінку Google)
     *     description: Відкривайте в браузері, а не через «Try it out» — це перенаправлення.
     *     responses:
     *       302: { description: Перенаправлення на accounts.google.com }
     */
    r.get('/google', (req, res) => {
      if (!this.googleEnabled) return res.redirect('/?error=google_not_configured');
      const state = crypto.randomBytes(16).toString('hex');
      res.cookie(STATE_COOKIE, state, this.cookieOptions(10 * 60 * 1000));
      const params = new URLSearchParams({
        client_id: this.config.google.clientId,
        redirect_uri: this.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        prompt: 'select_account',
      });
      return res.redirect(`${GOOGLE_AUTH_URL}?${params}`);
    });

    /**
     * @openapi
     * /auth/google/callback:
     *   get:
     *     tags: [Вхід]
     *     summary: Сюди Google повертає користувача після входу
     *     parameters:
     *       - { in: query, name: code, schema: { type: string } }
     *       - { in: query, name: state, schema: { type: string } }
     *     responses:
     *       302: { description: На головну (успіх) або на /?error=... }
     */
    r.get('/google/callback', async (req, res) => {
      const { code, state, error } = req.query;
      const expectedState = req.cookies?.[STATE_COOKIE];
      res.clearCookie(STATE_COOKIE, { path: '/' });
      if (error) return res.redirect(`/?error=${encodeURIComponent(error)}`);
      if (!code || !state || state !== expectedState) return res.redirect('/?error=bad_state');
      try {
        const profile = await this.fetchGoogleProfile(String(code));
        const player = await this.playerFromGoogle(profile);
        if (!player) return res.redirect('/?error=email_taken');
        this.issueSession(res, player);
        return res.redirect('/');
      } catch (err) {
        // мережеві помилки fetch ховають справжню причину в err.cause (ETIMEDOUT, ENOTFOUND...)
        const reason = err.name === 'TimeoutError' ? 'немає відповіді' : err.cause?.code || err.message;
        this.log.error?.(`Google OAuth error: ${reason}`);
        const unreachable = err.name === 'TimeoutError' || err.cause?.code;
        return res.redirect(`/?error=${unreachable ? 'google_unreachable' : 'oauth_failed'}`);
      }
    });

    /**
     * @openapi
     * /auth/dev:
     *   post:
     *     tags: [Вхід]
     *     summary: Тестовий вхід за іменем (лише якщо DEV_LOGIN=true)
     *     requestBody:
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             properties:
     *               name: { type: string, example: Тарас }
     *     responses:
     *       200: { description: Успішно }
     *       404: { description: Тестовий вхід вимкнено }
     */
    r.post('/dev', express.json(), async (req, res, next) => {
      if (!this.config.devLogin) return res.status(404).json({ error: 'NOT_FOUND' });
      const name = String(req.body?.name || '').trim();
      if (name.length < 2 || name.length > 32) {
        return res.status(400).json({ error: 'BAD_REQUEST', message: "Ім'я має містити від 2 до 32 символів." });
      }
      try {
        const player = await this.players.upsertByGoogleId({
          googleId: `dev:${name.toLowerCase()}`,
          username: name,
          email: `${name.toLowerCase().replace(/\s+/g, '.')}@dev.local`,
        });
        this.issueSession(res, player);
        return res.json({ player: publicPlayer(player) });
      } catch (err) {
        return next(err);
      }
    });

    /**
     * @openapi
     * /auth/logout:
     *   post:
     *     tags: [Вхід]
     *     summary: Вихід (видаляє cookie сесії)
     *     responses:
     *       200: { description: Готово }
     */
    r.post('/logout', (req, res) => {
      res.clearCookie(COOKIE_NAME, { path: '/' });
      res.json({ ok: true });
    });

    return r;
  }

  // Знаходимо гравця за Google-акаунтом. Якщо його ще немає, але є акаунт з тим самим
  // підтвердженим e-mail (реєстрація з паролем) — прив'язуємо Google до нього. Інакше — новий гравець.
  async playerFromGoogle(profile) {
    const byGoogle = await this.players.findByGoogleId(profile.sub);
    if (byGoogle) return byGoogle;
    const email = String(profile.email || '').toLowerCase();
    const byEmail = email ? await this.players.findByEmail(email) : null;
    if (byEmail) {
      if (profile.email_verified !== true || byEmail.googleId) return null;
      return this.players.linkGoogle(byEmail.id, profile.sub);
    }
    return this.players.create({
      googleId: profile.sub,
      username: String(profile.name || email.split('@')[0] || 'Гравець').slice(0, 32),
      email: email || `${profile.sub}@google.local`,
      emailVerified: profile.email_verified === true,
    });
  }

  // без обмеження часу сторінка входу «вантажилась би вічно», якщо Google не відповідає
  async fetchGoogleProfile(code) {
    const timeout = () => AbortSignal.timeout(this.config.externalTimeoutMs);
    const tokenRes = await this.fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      signal: timeout(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.config.google.clientId,
        client_secret: this.config.google.clientSecret,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) throw new Error(`token endpoint ${tokenRes.status}`);
    const { access_token: accessToken } = await tokenRes.json();
    const infoRes = await this.fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: timeout(),
    });
    if (!infoRes.ok) throw new Error(`userinfo endpoint ${infoRes.status}`);
    const profile = await infoRes.json();
    if (!profile.sub) throw new Error('profile without sub');
    return profile;
  }
}

function publicPlayer({ id, username, email, rating, emailVerified }) {
  return { id, username, email, rating, emailVerified };
}

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

module.exports = { AuthController };
