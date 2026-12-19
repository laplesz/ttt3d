import { Net } from './net.js';
import * as ui from './ui-manager.js';

const $ = (sel) => document.querySelector(sel);

const app = {
  config: null,
  me: null,
  net: null,
  scene: null,
  state: null,
  pending: false, // чекаємо відповіді на хід
  mode: null,
  deadline: null,
};

// таймер тут тільки для показу, поразку за час фіксує сервер
setInterval(() => {
  if (app.deadline === null || app.state?.status !== 'Active') {
    ui.renderTimer(null);
    return;
  }
  ui.renderTimer(Math.max(0, app.deadline - performance.now()), app.state.yourTurn);
}, 250);

const MODE_KEY = 'ttt3d.mode';
function loadMode() {
  try {
    return localStorage.getItem(MODE_KEY);
  } catch {
    return null;
  }
}
function saveMode(id) {
  app.mode = id;
  try {
    localStorage.setItem(MODE_KEY, id);
  } catch {
    /* сховище недоступне — не страшно */
  }
}

const LOGIN_ERRORS = {
  google_not_configured: 'Вхід через Google не налаштовано на сервері.',
  bad_state: 'Сеанс входу застарів. Спробуйте ще раз.',
  oauth_failed: 'Google не підтвердив вхід. Спробуйте ще раз.',
  access_denied: 'Ви скасували вхід через Google.',
  google_unreachable: 'Сервер не зміг зв’язатися з Google. Спробуйте пізніше або увійдіть паролем.',
  email_taken: 'Цей e-mail уже зареєстровано з паролем. Увійдіть паролем.',
};

async function api(path, opts) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function boot() {
  app.config = await api('/api/config');
  const ids = app.config.modes.map((m) => m.id);
  app.mode = ids.includes(loadMode()) ? loadMode() : app.config.defaultMode;
  ui.renderModes(app.config.modes, app.mode, saveMode);
  const params = new URLSearchParams(location.search);
  if (params.get('error')) {
    const el = $('#login-error');
    el.textContent = LOGIN_ERRORS[params.get('error')] || 'Не вдалося увійти. Спробуйте ще раз.';
    el.hidden = false;
    history.replaceState(null, '', '/');
  }
  const me = await api('/api/me');
  if (!me) return showLogin();
  return enter(me);
}

function showLogin() {
  $('#login-google').hidden = !app.config.googleEnabled;
  $('#login-dev').hidden = !app.config.devLogin;
  for (const f of ['#form-login', '#form-register']) $(f).reset();
  showTab('login');
  ui.show('login');
}

function showTab(which) {
  for (const t of ['login', 'register']) {
    $(`#tab-${t}`).setAttribute('aria-selected', String(t === which));
    $(`#form-${t}`).hidden = t !== which;
  }
  $('#auth-error').hidden = true;
}
$('#tab-login').addEventListener('click', () => showTab('login'));
$('#tab-register').addEventListener('click', () => showTab('register'));

function authError(text) {
  const el = $('#auth-error');
  el.textContent = text;
  el.hidden = false;
}

async function postAuth(path, body, button) {
  button.disabled = true;
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      authError(data.message || 'Не вдалося увійти. Спробуйте ще раз.');
      return;
    }
    $('#auth-error').hidden = true;
    enter(await api('/api/me'));
  } catch {
    authError('Сервер недоступний. Спробуйте пізніше.');
  } finally {
    button.disabled = false;
  }
}

$('#form-login').addEventListener('submit', (e) => {
  e.preventDefault();
  postAuth(
    '/auth/login',
    { email: $('#login-email').value, password: $('#login-password').value },
    e.submitter || $('#form-login button'),
  );
});

$('#form-register').addEventListener('submit', (e) => {
  e.preventDefault();
  postAuth(
    '/auth/register',
    { username: $('#reg-name').value, email: $('#reg-email').value, password: $('#reg-password').value },
    e.submitter || $('#form-register button'),
  );
});

$('#form-dev').addEventListener('submit', (e) => {
  e.preventDefault();
  postAuth('/auth/dev', { name: $('#dev-name').value.trim() }, e.submitter || $('#form-dev button'));
});

$('#btn-logout').addEventListener('click', async () => {
  await fetch('/auth/logout', { method: 'POST' });
  app.net?.close();
  app.net = null;
  showLogin();
});

async function enter(me) {
  app.me = me.player;
  if (!me.player.emailVerified) return showVerify();
  ui.renderProfile(me);
  ui.show('lobby');
  connect();
  refreshLobby();
  return undefined;
}

// ---- підтвердження пошти

let resendTimer = null;
function resendCooldown(sec) {
  const btn = $('#btn-resend');
  clearInterval(resendTimer);
  let left = sec;
  const tick = () => {
    btn.disabled = left > 0;
    btn.textContent = left > 0 ? `Надіслати ще раз (${left} с)` : 'Надіслати код ще раз';
    if (left-- <= 0) clearInterval(resendTimer);
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}

function showVerify() {
  $('#verify-email').textContent = app.me.email;
  $('#form-verify').reset();
  $('#verify-error').hidden = true;
  ui.show('verify');
  resendCooldown(60);
  $('#verify-code').focus();
}

function verifyError(text) {
  $('#verify-error').textContent = text;
  $('#verify-error').hidden = false;
}

$('#form-verify').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await fetch('/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: $('#verify-code').value }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    verifyError(data.message || 'Не вдалося перевірити код.');
    return;
  }
  clearInterval(resendTimer);
  enter(await api('/api/me'));
});

$('#btn-resend').addEventListener('click', async () => {
  const res = await fetch('/auth/verify/resend', { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (res.ok) {
    $('#verify-error').hidden = true;
    ui.toast('Новий код надіслано.');
    resendCooldown(60);
  } else {
    verifyError(data.message || 'Не вдалося надіслати лист.');
    if (res.status === 429) resendCooldown(Number(res.headers.get('retry-after')) || 60);
  }
});

$('#btn-verify-logout').addEventListener('click', async () => {
  clearInterval(resendTimer);
  await fetch('/auth/logout', { method: 'POST' });
  showLogin();
});

async function refreshLobby() {
  const [me, h, l] = await Promise.all([api('/api/me'), api('/api/me/history'), api('/api/leaderboard')]);
  if (!me) return showLogin();
  app.me = me.player;
  ui.renderProfile(me);
  ui.renderHistory(h.history);
  ui.renderLeaders(l.leaderboard, app.me.id);
  return undefined;
}

function connect() {
  if (app.net) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const net = new Net(`${proto}://${location.host}/ws`);
  app.net = net;

  net.on('open', () => ui.hideToast());
  net.on('close', ({ code }) => {
    if (code === 4000) ui.toast('Гра відкрита в іншій вкладці. Ця вкладка вимкнена.', { bad: true, ms: 0 });
    else if (!net.stopped) ui.toast('З’єднання втрачено. Підключаємося знову…', { bad: true, ms: 0 });
  });

  net.on('queue:waiting', ({ mode }) => showWait(null, mode));
  net.on('queue:left', () => {
    ui.show('lobby');
  });
  net.on('room:created', ({ code, mode }) => showWait(code, mode));
  net.on('match:canceled', () => {
    ui.show('lobby');
    refreshLobby();
  });
  net.on('match:start', (s) => startGame(s));
  net.on('match:state', (s) => {
    if (s.status) onState(s);
  });
  net.on('match:end', (s) => {
    onState(s);
    ui.renderResult(s, app.me.id);
  });
  net.on('move:rejected', ({ message }) => {
    app.pending = false;
    render();
    ui.toast(message, { bad: true });
  });
  net.on('opponent:disconnected', ({ graceMs }) =>
    ui.toast(
      `Суперник втратив з’єднання. Якщо він не повернеться за ${Math.round(graceMs / 1000)} с, вам зарахують перемогу.`,
      { ms: graceMs },
    ),
  );
  net.on('opponent:reconnected', () => ui.toast('Суперник повернувся в гру.'));
  net.on('error', ({ message }) => ui.toast(message, { bad: true }));
  net.connect();
}

$('#btn-quick').addEventListener('click', () => app.net.send('queue:join', { mode: app.mode }));
$('#btn-room').addEventListener('click', () => app.net.send('room:create', { mode: app.mode }));
$('#join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  app.net.send('room:join', { code: $('#join-code').value.trim().toUpperCase() });
});

function showWait(code, mode) {
  $('#wait-title').textContent = code ? 'Кімнату створено' : 'Шукаємо суперника…';
  $('#wait-mode').textContent = ui.MODE_TITLES[mode] ? `Режим: ${ui.MODE_TITLES[mode]}` : '';
  $('#wait-room').hidden = !code;
  $('#wait-queue').hidden = !!code;
  if (code) $('#room-code').textContent = code;
  ui.show('wait');
}

$('#btn-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#room-code').textContent);
    ui.toast('Код скопійовано.');
  } catch {
    ui.toast('Не вдалося скопіювати — перепишіть код вручну.', { bad: true });
  }
});

$('#btn-cancel-wait').addEventListener('click', () => {
  if (!$('#wait-room').hidden) app.net.send('match:leave');
  else app.net.send('queue:leave');
});

async function ensureScene() {
  if (app.scene) return;
  const [{ SceneManager }, { RaycasterHelper }] = await Promise.all([
    import('./SceneManager.js'),
    import('./RaycasterHelper.js'),
  ]);
  app.scene = new SceneManager($('#scene'));
  new RaycasterHelper(
    app.scene,
    (i) => makeMove(i),
    (i) => ui.highlightLayerCell(i),
  );
  ui.buildLayers(
    (i) => makeMove(i),
    (i) => {
      if (app.state?.yourTurn) app.scene.setHover(app.scene.cells[i]?.visible ? i : -1);
    },
  );
}

async function startGame(state) {
  $('#result').hidden = true;
  ui.show('game');
  await ensureScene();
  app.scene.resize();
  onState(state);
  const max = state.rules?.maxPieces;
  $('#rule-hint').textContent = max
    ? `У кожного не більше ${max} фігур. Напівпрозора фігура зникне з наступним ходом її власника.`
    : '';
  ui.toast(
    `${state.yourSymbol === 'X' ? 'Ви граєте хрестиками і ходите першим.' : 'Ви граєте нуликами. Першим ходить суперник.'}${max ? ` На полі в кожного до ${max} фігур — четверта прибирає найстарішу.` : ''}`,
    { ms: 6000 },
  );
}

async function onState(state) {
  if ($('#screen-game').hidden) {
    await startGame(state);
    return;
  }
  app.state = state;
  app.pending = false;
  app.deadline =
    state.turnRemainingMs === null || state.turnRemainingMs === undefined
      ? null
      : performance.now() + state.turnRemainingMs;
  render();
}

function render() {
  const s = app.state;
  if (!s || !app.scene) return;
  const interactive = s.status === 'Active' && s.yourTurn && !app.pending;
  app.scene.setBoard(s.board, {
    lastMove: s.lastMove,
    winningLine: s.winningLine,
    interactive,
    fading: s.status === 'Active' ? ui.fadingCells(s) : [],
  });
  ui.renderHud(s);
  ui.renderLayers(s, interactive);
  $('#btn-surrender').hidden = s.status !== 'Active';
}

function makeMove(i) {
  const s = app.state;
  if (!s || s.status !== 'Active' || !s.yourTurn || app.pending) return;
  if (s.board[i] !== null) {
    ui.toast('Ця клітинка вже зайнята. Оберіть іншу.', { bad: true });
    return;
  }
  const x = i % 3;
  const y = Math.floor(i / 3) % 3;
  const z = Math.floor(i / 9);
  app.pending = true;
  render();
  app.net.send('move', { x, y, z });
}

$('#btn-surrender').addEventListener('click', () => {
  if (window.confirm('Здатися? Суперникові буде зараховано перемогу.')) app.net.send('match:leave');
});
// шукаємо в тому ж режимі, що й минула партія
$('#btn-again').addEventListener('click', () => {
  $('#result').hidden = true;
  app.net.send('queue:join', { mode: app.state?.rules?.mode || app.mode });
});
$('#btn-lobby').addEventListener('click', () => {
  $('#result').hidden = true;
  ui.show('lobby');
  refreshLobby();
});

boot().catch((err) => {
  console.error(err);
  ui.toast('Сервер недоступний. Оновіть сторінку пізніше.', { bad: true, ms: 0 });
});
