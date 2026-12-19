import { N, idx } from './board.js';

const $ = (sel) => document.querySelector(sel);

export const SCREENS = ['login', 'verify', 'lobby', 'wait', 'game'];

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
  if (ms)
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, ms);
}
export function hideToast() {
  $('#toast').hidden = true;
}

const RESULT_WORD = { win: 'перемога', loss: 'поразка', draw: 'нічия' };
const fmtDate = new Intl.DateTimeFormat('uk-UA', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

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

// міні-карти шарів: згори — верхній шар (y = N-1); у сітці стовпці — x, рядки — z
export function buildLayers(onPick, onHover) {
  const list = $('#layers-list');
  list.parentElement.style.setProperty('--n', N);
  list.replaceChildren();
  for (let y = N - 1; y >= 0; y--) {
    const layer = document.createElement('div');
    layer.className = 'layer';
    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = `Шар ${y + 1}${y === N - 1 ? ' (верхній)' : y === 0 ? ' (нижній)' : ''}`;
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cellbtn';
        b.dataset.index = String(idx(x, y, z));
        b.setAttribute('aria-label', `Шар ${y + 1}, x=${x + 1}, z=${z + 1}`);
        b.addEventListener('click', () => onPick(Number(b.dataset.index)));
        b.addEventListener('mouseenter', () => onHover(Number(b.dataset.index)));
        b.addEventListener('mouseleave', () => onHover(-1));
        grid.append(b);
      }
    }
    layer.append(name, grid);
    list.append(layer);
  }
}

export function renderLayers(state, interactive) {
  const win = new Set((state.winningLine || []).map((c) => idx(...c)));
  const last = state.lastMove ? idx(state.lastMove.x, state.lastMove.y, state.lastMove.z) : -1;
  for (const b of document.querySelectorAll('.cellbtn')) {
    const i = Number(b.dataset.index);
    const v = state.board[i];
    b.textContent = v === 'X' ? '✕' : v === 'O' ? '○' : '';
    b.className = `cellbtn${v ? ` ${v}` : ''}${i === last ? ' last' : ''}${win.has(i) ? ' win' : ''}`;
    b.disabled = !interactive || v !== null;
  }
}

export function highlightLayerCell(i) {
  for (const b of document.querySelectorAll('.cellbtn')) b.classList.toggle('hover', Number(b.dataset.index) === i);
}

export function renderHud(state) {
  const x = state.players.find((p) => p.symbol === 'X');
  const o = state.players.find((p) => p.symbol === 'O');
  for (const [p, el] of [
    [x, $('#hud-x')],
    [o, $('#hud-o')],
  ]) {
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
  $('#hud-moves').textContent = `хід ${state.moveCount + 1}`;
  $('#hud-moves').hidden = state.status !== 'Active';
}

const REASON = {
  win: 'Чотири в ряд.',
  disconnect: 'Суперник втратив з’єднання і не повернувся — технічна перемога.',
  surrender: 'Суперник здався.',
  timeout: 'Суперник не встиг походити — технічна перемога.',
};

export function renderResult(state, meId) {
  let title;
  let text;
  if (state.winnerId === null) {
    title = 'Нічия';
    text = `Усі ${N * N * N} клітинок заповнені, а лінії немає.`;
  } else if (state.winnerId === meId) {
    title = 'Перемога!';
    text = REASON[state.endReason] || '';
  } else {
    title = 'Поразка';
    text =
      state.endReason === 'disconnect'
        ? 'Ви не повернулися в гру вчасно — зараховано технічну поразку.'
        : state.endReason === 'surrender'
          ? 'Ви здалися.'
          : state.endReason === 'timeout'
            ? 'Ви не встигли походити за відведений час — технічна поразка.'
            : 'Суперник зібрав чотири в ряд.';
  }
  $('#result-title').textContent = title;
  $('#result-text').textContent = text;
  const rc = state.ratingChanges?.[meId];
  if (rc) {
    const d = rc.after - rc.before;
    $('#result-rating').textContent = `Рейтинг: ${rc.before} → ${rc.after} (${d >= 0 ? '+' : ''}${d})`;
  } else {
    $('#result-rating').textContent = '';
  }
  $('#result').hidden = false;
}

export function renderTimer(remainingMs, mine) {
  const el = $('#hud-timer');
  if (remainingMs === null) {
    el.hidden = true;
    return;
  }
  const sec = Math.ceil(remainingMs / 1000);
  el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  el.classList.toggle('low', sec <= 10);
  el.title = mine ? 'Скільки лишилося на ваш хід' : 'Скільки лишилося на хід суперника';
  el.hidden = false;
}
