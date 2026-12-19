'use strict';
// Справжній сервер на випадковому порту. З TEST_DATABASE_URL — ще й на PostgreSQL.
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { load } = require('../src/config/config');
const { createApp, createRepositories } = require('../src/app');
const { createToken, verifyToken } = require('../src/controllers/session');

const silent = { info() {}, warn() {}, error() {} };

async function start(extraEnv = {}, options = {}) {
  const config = load({
    PORT: '0',
    DEV_LOGIN: 'true',
    SESSION_SECRET: 'test-secret',
    RECONNECT_GRACE_MS: '0',
    STORAGE: 'memory',
    ...extraEnv,
  });
  const ctx = createApp(config, { logger: silent, ...options });
  await new Promise((r) => ctx.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  return { ctx, base, config };
}

async function login(base, name) {
  const res = await fetch(`${base}/auth/dev`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const { player } = await res.json();
  return { cookie, player };
}

function client(base, cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { Cookie: cookie } });
    const inbox = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const i = waiters.findIndex((w) => w.type === msg.type);
      if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
      else inbox.push(msg);
    });
    ws.on('error', reject);
    const api = {
      ws,
      send: (type, data = {}) => ws.send(JSON.stringify({ type, ...data })),
      wait: (type, ms = 2000) => {
        const i = inbox.findIndex((m) => m.type === type);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error(`timeout waiting for ${type}`)), ms);
          waiters.push({
            type,
            resolve: (m) => {
              clearTimeout(timer);
              res(m);
            },
          });
        });
      },
      close: () => ws.close(),
    };
    ws.on('open', () => resolve(api));
  });
}

// замість справжньої пошти складаємо листи в масив
function captureMailer() {
  const sent = [];
  return {
    sent,
    send: async (mail) => {
      sent.push(mail);
    },
    lastCode: () => sent.at(-1).subject.match(/\d{6}/)[0],
  };
}

const postJson = (base, path, body, cookie) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body ?? {}),
  });

function scenarios(label, env) {
  test(`${label}: T23. Неавторизований доступ до API та WebSocket заборонено`, async () => {
    const { ctx, base } = await start(env);
    try {
      assert.equal((await fetch(`${base}/api/me`)).status, 401);
      await assert.rejects(client(base, 'ttt_session=forged.token'), /401/);
    } finally {
      await ctx.close();
    }
  });

  test(`${label}: T24. Дві вкладки: повна партія через WebSocket, перемога X, статистика в API`, async () => {
    const { ctx, base } = await start(env);
    try {
      const a = await login(base, `Alice${Date.now()}`);
      const b = await login(base, `Bob${Date.now()}`);
      const ca = await client(base, a.cookie);
      const cb = await client(base, b.cookie);
      await ca.wait('hello');
      await cb.wait('hello');

      ca.send('queue:join');
      await ca.wait('queue:waiting');
      cb.send('queue:join');
      const sa = await ca.wait('match:start');
      await cb.wait('match:start');
      assert.equal(sa.yourSymbol, 'X');

      cb.send('move', { x: 0, y: 0, z: 0 });
      assert.equal((await cb.wait('move:rejected')).code, 'NOT_YOUR_TURN');
      ca.send('move', { x: 'a', y: 0, z: 9 });
      assert.equal((await ca.wait('move:rejected')).code, 'BAD_COORDS');

      const moves = [
        [ca, 0, 0, 0],
        [cb, 0, 2, 2],
        [ca, 1, 0, 0],
        [cb, 1, 2, 2],
      ];
      for (const [c, x, y, z] of moves) {
        c.send('move', { x, y, z });
        await ca.wait('match:state');
        await cb.wait('match:state');
      }
      ca.send('move', { x: 2, y: 0, z: 0 });
      const endA = await ca.wait('match:end');
      const endB = await cb.wait('match:end');
      assert.equal(endA.winnerId, a.player.id);
      assert.equal(endB.ratingChanges[b.player.id].after, 984);

      const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: a.cookie } })).json();
      assert.equal(me.stats.wins, 1);
      assert.equal(me.player.rating, 1016);
      const hist = await (await fetch(`${base}/api/me/history`, { headers: { Cookie: b.cookie } })).json();
      assert.equal(hist.history[0].result, 'loss');
      assert.equal(hist.history[0].moves, 5);
      const lb = await (await fetch(`${base}/api/leaderboard`, { headers: { Cookie: b.cookie } })).json();
      assert.ok(lb.leaderboard.some((p) => p.id === a.player.id && p.rating === 1016));
      ca.close();
      cb.close();
    } finally {
      await ctx.close();
    }
  });

  test(`${label}: T25. Закриття вкладки під час гри → технічна перемога суперника`, async () => {
    const { ctx, base } = await start(env);
    try {
      const a = await login(base, `Ann${Date.now()}`);
      const b = await login(base, `Ben${Date.now()}`);
      const ca = await client(base, a.cookie);
      const cb = await client(base, b.cookie);
      ca.send('room:create');
      const { code } = await ca.wait('room:created');
      cb.send('room:join', { code });
      await ca.wait('match:start');
      await cb.wait('match:start');
      ca.close();
      const end = await cb.wait('match:end');
      assert.equal(end.winnerId, b.player.id);
      assert.equal(end.endReason, 'disconnect');
      cb.close();
    } finally {
      await ctx.close();
    }
  });

  test(`${label}: T26. Друга вкладка того ж гравця витісняє першу`, async () => {
    const { ctx, base } = await start(env);
    try {
      const a = await login(base, `Solo${Date.now()}`);
      const c1 = await client(base, a.cookie);
      await c1.wait('hello');
      const closed = new Promise((r) => c1.ws.on('close', (code) => r(code)));
      const c2 = await client(base, a.cookie);
      await c1.wait('session:replaced');
      assert.equal(await closed, 4000);
      await c2.wait('hello');
      c2.close();
    } finally {
      await ctx.close();
    }
  });

  test(`${label}: T30. Перезапуск сервера посеред партії: гравці перепідключаються й грають далі`, async () => {
    // у пам'яті дані живуть, лише поки живий об'єкт, тому для memory передаємо те саме сховище
    const shared =
      env.STORAGE === 'postgres' ? null : { ...createRepositories(load({ STORAGE: 'memory' })), close: async () => {} };
    const opts = shared ? { repositories: shared } : {};
    const grace = { RECONNECT_GRACE_MS: '2000' };
    const first = await start({ ...env, ...grace }, opts);
    const { base } = first;
    let { ctx } = first;
    try {
      const a = await login(base, `Re${Date.now()}`);
      const b = await login(base, `Start${Date.now()}`);
      let ca = await client(base, a.cookie);
      let cb = await client(base, b.cookie);
      ca.send('queue:join');
      await ca.wait('queue:waiting');
      cb.send('queue:join');
      await ca.wait('match:start');
      await cb.wait('match:start');
      ca.send('move', { x: 0, y: 0, z: 0 });
      await cb.wait('match:state');
      await ctx.close();

      const port = new URL(base).port;
      ({ ctx } = await start({ ...env, ...grace, PORT: port }, opts));
      ctx.server.close();
      await new Promise((r) => ctx.server.listen(Number(port), '127.0.0.1', r));
      assert.deepEqual(await ctx.restore(), { canceled: 0, restored: 1 });
      ca = await client(base, a.cookie);
      await ca.wait('match:state');
      cb = await client(base, b.cookie);
      const s = await cb.wait('match:state');
      assert.equal(s.board[0], 'X', 'хід до перезапуску на місці');
      assert.equal(s.yourTurn, true);
      await ca.wait('match:state'); // суперник повернувся
      cb.send('move', { x: 2, y: 2, z: 2 });
      const s2 = await ca.wait('match:state');
      assert.equal(s2.moveCount, 2);
      ca.close();
      cb.close();
    } finally {
      await ctx.close();
    }
  });

  test(`${label}: T50. Реєстрація й вхід за e-mail і паролем`, async () => {
    const { ctx, base } = await start(env);
    try {
      const email = `Olena${Date.now()}@Example.com`;
      const post = (path, body, cookie) =>
        fetch(`${base}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
          body: JSON.stringify(body),
        });

      const reg = await post('/auth/register', { username: 'Олена', email, password: 'correct horse' });
      assert.equal(reg.status, 201);
      const body = await reg.json();
      assert.equal(body.player.email, email.toLowerCase(), 'e-mail зберігається малими літерами');
      assert.equal(body.player.passwordHash, undefined, 'хеш пароля не віддаємо клієнту');
      const cookie = reg.headers.get('set-cookie').split(';')[0];
      const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
      assert.equal(me.player.username, 'Олена');

      assert.equal(
        (await post('/auth/register', { username: 'Інша', email: email.toUpperCase(), password: '12345678' })).status,
        409,
      );
      const weak = await post('/auth/register', { username: 'Ок', email: `x${Date.now()}@ex.com`, password: '123' });
      assert.equal(weak.status, 400);
      assert.equal((await weak.json()).error, 'WEAK_PASSWORD');
      assert.equal(
        (await post('/auth/register', { username: 'Ок', email: 'не-email', password: '12345678' })).status,
        400,
      );

      const ok = await post('/auth/login', { email, password: 'correct horse' });
      assert.equal(ok.status, 200);
      assert.ok(ok.headers.get('set-cookie').startsWith('ttt_session='));

      const wrong = await post('/auth/login', { email, password: 'wrong password' });
      const nobody = await post('/auth/login', { email: `nobody${Date.now()}@ex.com`, password: 'whatever1' });
      assert.equal(wrong.status, 401);
      assert.equal(nobody.status, 401);
      assert.equal((await wrong.json()).message, (await nobody.json()).message, 'не підказуємо, чи існує акаунт');
    } finally {
      await ctx.close();
    }
  });

  test(`${label}: T55. Підтвердження пошти: без коду грати не можна, з правильним кодом — можна`, async () => {
    const mailer = captureMailer();
    const { ctx, base } = await start(env, { mailer });
    try {
      const email = `verify${Date.now()}@ex.com`;
      const reg = await postJson(base, '/auth/register', { username: 'Нова', email, password: 'password123' });
      assert.equal(reg.status, 201);
      assert.equal((await reg.json()).mailSent, true);
      const cookie = reg.headers.get('set-cookie').split(';')[0];
      assert.equal(mailer.sent.length, 1);
      assert.equal(mailer.sent[0].to, email);
      assert.ok(!mailer.sent[0].html.includes('undefined'));

      const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
      assert.equal(me.player.emailVerified, false);
      assert.equal((await fetch(`${base}/api/me/history`, { headers: { Cookie: cookie } })).status, 403);
      await assert.rejects(client(base, cookie), /403/, 'без підтвердження WebSocket закритий');

      const wrong = await postJson(
        base,
        '/auth/verify',
        { code: '000000' === mailer.lastCode() ? '111111' : '000000' },
        cookie,
      );
      assert.equal(wrong.status, 400);
      assert.match((await wrong.json()).message, /Залишилось спроб: 4/);

      assert.equal((await postJson(base, '/auth/verify', { code: mailer.lastCode() }, cookie)).status, 200);
      const me2 = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
      assert.equal(me2.player.emailVerified, true);
      const c = await client(base, cookie);
      await c.wait('hello');
      c.close();
    } finally {
      await ctx.close();
    }
  });

  test(`${label}: T27. Некоректний JSON і невідомий тип повідомлення не ламають сервер`, async () => {
    const { ctx, base } = await start(env);
    try {
      const a = await login(base, `Fuzz${Date.now()}`);
      const c = await client(base, a.cookie);
      c.ws.send('{not json');
      assert.equal((await c.wait('error')).code, 'BAD_REQUEST');
      c.send('hack:the:planet');
      assert.equal((await c.wait('error')).code, 'BAD_REQUEST');
      c.send('move', { x: 0, y: 0, z: 0 });
      assert.equal((await c.wait('move:rejected')).code, 'NOT_IN_MATCH');
      c.send('queue:join', { mode: 'no-such-mode' });
      assert.equal((await c.wait('error')).code, 'UNKNOWN_MODE');
      const health = await (await fetch(`${base}/healthz`)).json();
      assert.equal(health.status, 'ok');
      c.close();
    } finally {
      await ctx.close();
    }
  });
}

scenarios('memory', {});
if (process.env.TEST_DATABASE_URL) {
  scenarios('postgres', { STORAGE: 'postgres', DATABASE_URL: process.env.TEST_DATABASE_URL });
}

test('T28. Токен сесії: підробка, прострочення й чужий ключ відхиляються', () => {
  const tok = createToken('player-1', 'k1', 1);
  assert.equal(verifyToken(tok, 'k1'), 'player-1');
  assert.equal(verifyToken(tok, 'k2'), null);
  const [body, mac] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ pid: 'admin', exp: Date.now() + 1e9 })).toString('base64url');
  assert.equal(verifyToken(`${forged}.${mac}`, 'k1'), null);
  assert.equal(verifyToken(createToken('p', 'k1', -1), 'k1'), null);
  assert.equal(verifyToken(`${body}`, 'k1'), null);
});

test('T29. Google OAuth: callback обмінює код, створює гравця і видає сесію (Google імітовано)', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push(String(url));
    if (String(url).includes('oauth2.googleapis.com/token')) {
      assert.match(String(opts.body), /code=abc/);
      return { ok: true, json: async () => ({ access_token: 'at' }) };
    }
    return { ok: true, json: async () => ({ sub: 'g-123', name: 'Dmytro V', email: 'd@gmail.com' }) };
  };
  const { ctx, base } = await start(
    { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', DEV_LOGIN: 'false' },
    { fetchImpl: fakeFetch },
  );
  try {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.equal(cfg.googleEnabled, true);
    assert.equal(cfg.devLogin, false);
    const r1 = await fetch(`${base}/auth/google`, { redirect: 'manual' });
    assert.equal(r1.status, 302);
    const loc = new URL(r1.headers.get('location'));
    assert.equal(loc.host, 'accounts.google.com');
    const state = loc.searchParams.get('state');
    const stateCookie = r1.headers.get('set-cookie').split(';')[0];

    const bad = await fetch(`${base}/auth/google/callback?code=abc&state=wrong`, {
      redirect: 'manual',
      headers: { Cookie: stateCookie },
    });
    assert.match(bad.headers.get('location'), /error=bad_state/);

    const r2 = await fetch(`${base}/auth/google/callback?code=abc&state=${state}`, {
      redirect: 'manual',
      headers: { Cookie: stateCookie },
    });
    assert.equal(r2.headers.get('location'), '/');
    const session = r2.headers
      .getSetCookie()
      .find((c) => c.startsWith('ttt_session='))
      .split(';')[0];
    const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: session } })).json();
    assert.equal(me.player.username, 'Dmytro V');
    assert.equal(calls.length, 2);
    assert.equal((await fetch(`${base}/auth/dev`, { method: 'POST' })).status, 404, 'тестовий вхід вимкнено');
  } finally {
    await ctx.close();
  }
});

test('T51. Захист від підбору пароля: після ліміту спроб — 429', async () => {
  const { ctx, base } = await start({ AUTH_RATE_LIMIT: '3' });
  try {
    const attempt = () =>
      fetch(`${base}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.com', password: 'guess-guess' }),
      });
    for (let i = 0; i < 3; i++) assert.equal((await attempt()).status, 401);
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  } finally {
    await ctx.close();
  }
});

test("T52. Google: новий гравець, прив'язка до акаунта з тим самим e-mail, відмова для непідтвердженого e-mail", async () => {
  let profile;
  const fakeFetch = async (url) => {
    if (String(url).includes('/token')) return { ok: true, json: async () => ({ access_token: 'at' }) };
    return { ok: true, json: async () => profile };
  };
  const { ctx, base } = await start({ GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec' }, { fetchImpl: fakeFetch });
  const googleLogin = async () => {
    const r1 = await fetch(`${base}/auth/google`, { redirect: 'manual' });
    const state = new URL(r1.headers.get('location')).searchParams.get('state');
    const stateCookie = r1.headers.get('set-cookie').split(';')[0];
    const r2 = await fetch(`${base}/auth/google/callback?code=c&state=${state}`, {
      redirect: 'manual',
      headers: { Cookie: stateCookie },
    });
    const session = r2.headers.getSetCookie().find((c) => c.startsWith('ttt_session='));
    if (!session) return { location: r2.headers.get('location') };
    const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: session.split(';')[0] } })).json();
    return { location: r2.headers.get('location'), player: me.player };
  };
  try {
    const reg = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Данило', email: 'danylo@gmail.com', password: 'password123' }),
    });
    const registered = (await reg.json()).player;

    profile = { sub: 'g-1', name: 'Danylo V', email: 'Danylo@gmail.com', email_verified: true };
    const linked = await googleLogin();
    assert.equal(linked.player.id, registered.id, 'той самий акаунт');
    assert.equal(linked.player.emailVerified, true, 'Google підтвердив пошту');
    assert.equal(linked.player.username, 'Данило', "ім'я з реєстрації не перезаписується");
    assert.equal((await googleLogin()).player.id, registered.id, 'повторний вхід через Google');

    profile = { sub: 'g-2', name: 'Нова Людина', email: 'new@gmail.com', email_verified: true };
    const created = await googleLogin();
    assert.equal(created.player.username, 'Нова Людина');

    await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Хтось', email: 'victim@gmail.com', password: 'password123' }),
    });
    profile = { sub: 'g-3', name: 'Зловмисник', email: 'victim@gmail.com', email_verified: false };
    assert.match((await googleLogin()).location, /error=email_taken/, "непідтверджений e-mail не прив'язуємо");
  } finally {
    await ctx.close();
  }
});

test('T53. Пароль зберігається як хеш scrypt із сіллю', async () => {
  const { hashPassword, verifyPassword } = require('../src/controllers/password');
  const a = await hashPassword('secret-pass');
  const b = await hashPassword('secret-pass');
  assert.match(a, /^scrypt\$/);
  assert.ok(!a.includes('secret-pass'));
  assert.notEqual(a, b, 'різна сіль — різні хеші');
  assert.equal(await verifyPassword('secret-pass', a), true);
  assert.equal(await verifyPassword('wrong', a), false);
  assert.equal(await verifyPassword('secret-pass', 'garbage'), false);
});

test('T54. Swagger: документація API доступна й описує всі маршрути', async () => {
  const { ctx, base } = await start();
  try {
    const spec = await (await fetch(`${base}/api-docs.json`)).json();
    assert.equal(spec.openapi, '3.0.3');
    for (const p of ['/auth/register', '/auth/login', '/api/me', '/api/me/history', '/api/leaderboard']) {
      assert.ok(spec.paths[p], `немає ${p}`);
    }
    const page = await fetch(`${base}/api-docs/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /swagger-ui/);
  } finally {
    await ctx.close();
  }
});

test('T56. Код: 5 невдалих спроб — блок, повторна відправка не частіше разу на хвилину, новий код працює', async () => {
  const mailer = captureMailer();
  const repos = { ...createRepositories(load({ STORAGE: 'memory' })), close: async () => {} };
  const { ctx, base } = await start({}, { mailer, repositories: repos });
  try {
    const reg = await postJson(base, '/auth/register', {
      username: 'Тест',
      email: 'limit@ex.com',
      password: 'password123',
    });
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    const good = mailer.lastCode();
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.equal((await postJson(base, '/auth/verify', { code: bad }, cookie)).status, 400);
    const blocked = await postJson(base, '/auth/verify', { code: good }, cookie);
    assert.equal((await blocked.json()).error, 'TOO_MANY_ATTEMPTS', 'навіть правильний код уже не приймається');

    const soon = await postJson(base, '/auth/verify/resend', {}, cookie);
    assert.equal(soon.status, 429);
    assert.ok(Number(soon.headers.get('retry-after')) > 0);

    const player = await repos.playerRepository.findByEmail('limit@ex.com');
    repos.playerRepository.s.players.get(player.id).verifySentAt = new Date(Date.now() - 61_000); // «минула хвилина»
    assert.equal((await postJson(base, '/auth/verify/resend', {}, cookie)).status, 200);
    assert.equal(mailer.sent.length, 2);
    assert.equal((await postJson(base, '/auth/verify', { code: mailer.lastCode() }, cookie)).status, 200);
  } finally {
    await ctx.close();
  }
});

test('T57. Код застарів: при вході паролем автоматично надсилається новий', async () => {
  const mailer = captureMailer();
  const repos = { ...createRepositories(load({ STORAGE: 'memory' })), close: async () => {} };
  const { ctx, base } = await start({}, { mailer, repositories: repos });
  try {
    const reg = await postJson(base, '/auth/register', {
      username: 'Пізно',
      email: 'late@ex.com',
      password: 'password123',
    });
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    const id = (await repos.playerRepository.findByEmail('late@ex.com')).id;
    repos.playerRepository.s.players.get(id).verifyExpiresAt = new Date(Date.now() - 1000);
    assert.equal(
      (await (await postJson(base, '/auth/verify', { code: mailer.lastCode() }, cookie)).json()).error,
      'CODE_EXPIRED',
    );

    const login = await postJson(base, '/auth/login', { email: 'late@ex.com', password: 'password123' });
    assert.equal(login.status, 200);
    assert.equal(mailer.sent.length, 2, 'новий лист');
    const cookie2 = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await postJson(base, '/auth/verify', { code: mailer.lastCode() }, cookie2)).status, 200);
  } finally {
    await ctx.close();
  }
});

test('T58. Лист через Brevo: правильний запит до API', async () => {
  const { BrevoMailer } = require('../src/services/mailer');
  let req;
  const m = new BrevoMailer({
    apiKey: 'key-123',
    from: 'game@ex.com',
    fromName: 'Гра',
    fetchImpl: async (url, opts) => {
      req = { url, opts };
      return { ok: true };
    },
  });
  await m.send({ to: 'a@b.com', subject: 'Код: 123456', text: 't', html: '<p>h</p>' });
  assert.equal(req.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(req.opts.headers['api-key'], 'key-123');
  const body = JSON.parse(req.opts.body);
  assert.deepEqual(body.to, [{ email: 'a@b.com' }]);
  assert.equal(body.sender.email, 'game@ex.com');
});

test('T59. Google не відповідає: замість вічного завантаження — помилка через таймаут', async () => {
  const hangingFetch = (url, opts) =>
    new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(opts.signal.reason)));
  const { ctx, base } = await start(
    { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', EXTERNAL_TIMEOUT_MS: '150' },
    { fetchImpl: hangingFetch },
  );
  try {
    const r1 = await fetch(`${base}/auth/google`, { redirect: 'manual' });
    const state = new URL(r1.headers.get('location')).searchParams.get('state');
    const t0 = Date.now();
    const r2 = await fetch(`${base}/auth/google/callback?code=c&state=${state}`, {
      redirect: 'manual',
      headers: { Cookie: r1.headers.get('set-cookie').split(';')[0] },
    });
    assert.match(r2.headers.get('location'), /error=google_unreachable/);
    assert.ok(Date.now() - t0 < 2000, 'відповідь швидко, а не вічно');
  } finally {
    await ctx.close();
  }
});
