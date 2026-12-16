// Інтерфейс користувача: перемикання екранів, HUD, шари поля, повідомлення.
const $ = (sel) => document.querySelector(sel);

export const SCREENS = ['login', 'lobby', 'wait', 'game'];

export function show(screen) {
  for (const s of SCREENS) $(`#screen-${s}`).hidden = s !== screen;
}

let toastTimer = null;
export function toast(text, { bad = false, ms = 3500 } = {}) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.toggle('bad', bad);
  el.hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
export function hideToast() { $('#toast').hidden = true; }

const RESULT_WORD = { win: 'перемога', loss: 'поразка', draw: 'нічия' };
/** Назви режимів (заповнюються з /api/config). */
export const MODE_TITLES = {};

/** Будує перемикач режимів у лобі. */
export function renderModes(modes, selected, onChange) {
  const box = $('#modes');
  box.querySelectorAll('.mode').forEach((el) => el.remove());
  for (const m of modes) {
    MODE_TITLES[m.id] = m.title;
    const label = document.createElement('label');
    label.className = 'mode';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'mode';
    input.value = m.id;
    input.checked = m.id === selected;
    input.addEventListener('change', () => onChange(m.id));
    const title = document.createElement('span');
    title.className = 'mode-title';
    title.textContent = m.title;
    if (m.ranked) {
      const r = document.createElement('span');
      r.className = 'mode-rank';
      r.textContent = 'рейтинговий';
      title.append(r);
    }
    const desc = document.createElement('span');
    desc.className = 'mode-desc';
    desc.textContent = m.description;
    label.append(input, title, desc);
    box.append(label);
  }
}
const fmtDate = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function renderProfile({ player, stats }) {
  $('#me-name').textContent = player.username;
  $('#me-rating').textContent = `рейтинг ${player.rating}`;
  $('#st-wins').textContent = stats.wins;
  $('#st-losses').textContent = stats.losses;
  $('#st-draws').textContent = stats.draws;
}

export function renderHistory(history) {
  const tbody = $('#history tbody');
  tbody.replaceChildren();
  for (const h of history) {
    const tr = document.createElement('tr');
    const cells = [
      [h.opponent],
      [MODE_TITLES[h.mode] || '—'],
      [h.symbol === 'X' ? '✕' : '○', `sym-${h.symbol}`],
      [RESULT_WORD[h.result], `res-${h.result}`],
      [String(h.moves)],
      [h.endedAt ? fmtDate.format(new Date(h.endedAt)) : ''],
    ];
    for (const [text, cls] of cells) {
      const td = document.createElement('td');
      td.textContent = text;
      if (cls) td.className = cls;
      tr.append(td);
    }
    tbody.append(tr);
  }
  $('#history').hidden = history.length === 0;
  $('#history-empty').hidden = history.length > 0;
}

export function renderLeaders(list, meId) {
  const ol = $('#leaders');
  ol.replaceChildren();
  for (const p of list) {
    const li = document.createElement('li');
    li.textContent = p.username;
    const s = document.createElement('span');
    s.textContent = p.rating;
    li.append(s);
    if (p.id === meId) li.classList.add('is-me');
    ol.append(li);
  }
}

/** Будує три 2D-сітки шарів (y = 0, 1, 2); у кожній стовпці — x, рядки — z. */
export function buildLayers(onPick, onHover) {
  for (let y = 0; y < 3; y++) {
    const grid = $(`#layer-${y} .grid`);
    grid.replaceChildren();
    for (let z = 0; z < 3; z++) { // верхній рядок — дальній край куба
      for (let x = 0; x < 3; x++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cellbtn';
        b.dataset.index = String(x + y * 3 + z * 9);
        b.setAttribute('aria-label', `Клітинка x=${x}, y=${y}, z=${z}`);
        b.addEventListener('click', () => onPick(Number(b.dataset.index)));
        b.addEventListener('mouseenter', () => onHover(Number(b.dataset.index)));
        b.addEventListener('mouseleave', () => onHover(-1));
        grid.append(b);
      }
    }
  }
}

/** Індекси фігур, що зникнуть наступним ходом свого власника. */
export function fadingCells(state) {
  const n = state.nextToVanish || {};
  return [n.X, n.O].filter(Boolean).map(([x, y, z]) => x + y * 3 + z * 9);
}

export function renderLayers(state, interactive) {
  const win = new Set((state.winningLine || []).map(([x, y, z]) => x + y * 3 + z * 9));
  const fading = new Set(state.status === 'Active' ? fadingCells(state) : []);
  const last = state.lastMove ? state.lastMove.x + state.lastMove.y * 3 + state.lastMove.z * 9 : -1;
  for (const b of document.querySelectorAll('.cellbtn')) {
    const i = Number(b.dataset.index);
    const v = state.board[i];
    b.textContent = v === 'X' ? '✕' : v === 'O' ? '○' : '';
    b.className = `cellbtn${v ? ` ${v}` : ''}${i === last ? ' last' : ''}${win.has(i) ? ' win' : ''}${fading.has(i) ? ' fading' : ''}`;
    b.disabled = !interactive || v !== null;
  }
}

export function highlightLayerCell(i) {
  for (const b of document.querySelectorAll('.cellbtn')) b.classList.toggle('hover', Number(b.dataset.index) === i);
}

export function renderHud(state) {
  const x = state.players.find((p) => p.symbol === 'X');
  const o = state.players.find((p) => p.symbol === 'O');
  for (const [p, el] of [[x, $('#hud-x')], [o, $('#hud-o')]]) {
    el.querySelector('.who').textContent = p ? p.username + (p.symbol === state.yourSymbol ? ' (ви)' : '') : '—';
    el.querySelector('.pr').textContent = p ? p.rating : '';
    el.classList.toggle('is-turn', state.status === 'Active' && p && state.turn === p.symbol);
    el.classList.toggle('is-offline', !!p && !p.connected);
  }
  const turn = $('#hud-turn');
  if (state.status === 'Active') {
    turn.textContent = state.yourTurn ? 'Ваш хід' : 'Хід суперника';
    turn.className = `turn ${state.yourTurn ? 'mine' : 'theirs'}`;
  } else {
    turn.textContent = 'Партію завершено';
    turn.className = 'turn';
  }
  const limit = state.rules?.moveLimit;
  const mode = MODE_TITLES[state.rules?.mode];
  const move = limit ? `хід ${Math.min(state.moveCount + 1, limit)} із ${limit}` : `хід ${state.moveCount + 1}`;
  $('#hud-moves').textContent = mode ? `${mode}, ${move}` : move;
  $('#hud-moves').hidden = state.status !== 'Active';
}

const REASON = {
  win: 'Три в ряд.',
  disconnect: 'Суперник втратив з’єднання і не повернувся — технічна перемога.',
  surrender: 'Суперник здався.',
  timeout: 'Суперник не встиг походити — технічна перемога.',
};

export function renderResult(state, meId) {
  let title; let text;
  if (state.winnerId === null) {
    title = 'Нічия';
    text = state.rules?.moveLimit && state.moveCount >= state.rules.moveLimit
      ? `Минуло ${state.rules.moveLimit} ходів, а лінії так ніхто й не склав.`
      : 'Усі 27 клітинок заповнені, а лінії немає.';
  }
  else if (state.winnerId === meId) { title = 'Перемога!'; text = REASON[state.endReason] || ''; }
  else {
    title = 'Поразка';
    text = state.endReason === 'disconnect' ? 'Ви не повернулися в гру вчасно — зараховано технічну поразку.'
      : state.endReason === 'surrender' ? 'Ви здалися.'
        : state.endReason === 'timeout' ? 'Ви не встигли походити за відведений час — технічна поразка.'
          : 'Суперник зібрав три в ряд.';
  }
  $('#result-title').textContent = title;
  $('#result-text').textContent = text;
  const rc = state.ratingChanges?.[meId];
  if (rc) {
    const d = rc.after - rc.before;
    $('#result-rating').textContent = `Рейтинг: ${rc.before} → ${rc.after} (${d >= 0 ? '+' : ''}${d})`;
  } else {
    $('#result-rating').textContent = state.rules?.ranked === false ? 'Товариська партія: рейтинг не змінюється.' : '';
  }
  $('#result').hidden = false;
}

/** Показує залишок часу на хід: «0:27»; останні 10 секунд — червоним. */
export function renderTimer(remainingMs, mine) {
  const el = $('#hud-timer');
  if (remainingMs === null) { el.hidden = true; return; }
  const sec = Math.ceil(remainingMs / 1000);
  el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  el.classList.toggle('low', sec <= 10);
  el.title = mine ? 'Скільки лишилося на ваш хід' : 'Скільки лишилося на хід суперника';
  el.hidden = false;
}
