'use strict';
/**
 * Пакет «Об'єкти управління». Автентифікація через Google OAuth 2.0 (Authorization Code Flow).
 *
 * 1. GET /auth/google           → перенаправлення на сторінку входу Google (з параметром state)
 * 2. GET /auth/google/callback  → обмін коду на токен, отримання профілю (id, ім'я, e-mail)
 * 3. Створення/оновлення гравця в БД і видача cookie сесії.
 *
 * Якщо DEV_LOGIN=true, доступний спрощений вхід POST /auth/dev {name} — для розробки й демонстрації
 * (дозволяє відкрити двох гравців у двох вкладках без двох Google-акаунтів).
 */
const crypto = require('node:crypto');
const express = require('express');
const { COOKIE_NAME, createToken, verifyToken } = require('./session');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const STATE_COOKIE = 'ttt_oauth_state';

class AuthController {
  /**
   * @param {{config: object, playerRepository: object, fetchImpl?: Function, logger?: Console}} deps
   */
  constructor({ config, playerRepository, fetchImpl = globalThis.fetch, logger = console }) {
    this.config = config;
    this.players = playerRepository;
    this.fetch = fetchImpl;
    this.log = logger;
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

  /** Повертає гравця за cookie сесії або null. */
  async playerFromToken(token) {
    const pid = verifyToken(token, this.config.sessionSecret);
    return pid ? this.players.findById(pid) : null;
  }

  /** Middleware: кладе req.player або відповідає 401. */
  requireAuth() {
    return async (req, res, next) => {
      try {
        const player = await this.playerFromToken(req.cookies?.[COOKIE_NAME]);
        if (!player) return res.status(401).json({ error: 'UNAUTHORIZED' });
        req.player = player;
        return next();
      } catch (err) {
        return next(err);
      }
    };
  }

  router() {
    const r = express.Router();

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

    r.get('/google/callback', async (req, res) => {
      const { code, state, error } = req.query;
      const expectedState = req.cookies?.[STATE_COOKIE];
      res.clearCookie(STATE_COOKIE, { path: '/' });
      if (error) return res.redirect(`/?error=${encodeURIComponent(error)}`);
      if (!code || !state || state !== expectedState) return res.redirect('/?error=bad_state');
      try {
        const profile = await this.fetchGoogleProfile(String(code));
        const player = await this.players.upsertByGoogleId({
          googleId: profile.sub,
          username: (profile.name || profile.email || 'Гравець').slice(0, 64),
          email: profile.email || '',
        });
        this.issueSession(res, player);
        return res.redirect('/');
      } catch (err) {
        this.log.error?.('Google OAuth error:', err.message);
        return res.redirect('/?error=oauth_failed');
      }
    });

    r.post('/dev', express.json(), async (req, res, next) => {
      if (!this.config.devLogin) return res.status(404).json({ error: 'NOT_FOUND' });
      const name = String(req.body?.name || '').trim();
      if (name.length < 2 || name.length > 32) {
        return res.status(400).json({ error: 'BAD_REQUEST', message: "Ім'я має містити від 2 до 32 символів." });
      }
      try {
        const player = await this.players.upsertByGoogleId({
          googleId: `dev:${name.toLowerCase()}`, username: name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@dev.local`,
        });
        this.issueSession(res, player);
        return res.json({ player });
      } catch (err) {
        return next(err);
      }
    });

    r.post('/logout', (req, res) => {
      res.clearCookie(COOKIE_NAME, { path: '/' });
      res.json({ ok: true });
    });

    return r;
  }

  async fetchGoogleProfile(code) {
    const tokenRes = await this.fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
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
    const infoRes = await this.fetch(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!infoRes.ok) throw new Error(`userinfo endpoint ${infoRes.status}`);
    const profile = await infoRes.json();
    if (!profile.sub) throw new Error('profile without sub');
    return profile;
  }
}

module.exports = { AuthController };
