'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GameManager } = require('../src/logic/GameManager');
const { MatchmakingService } = require('../src/logic/MatchmakingService');
const { GameLogic } = require('../src/logic/GameLogic');
const {
  MemoryStore,
  MemoryPlayerRepository,
  MemoryMatchRepository,
} = require('../src/repositories/memory/MemoryRepositories');
const { ErrorCodes } = require('../src/common/ServiceResult');

const silent = { info() {}, warn() {}, error() {} };

// замість WebSocket — просто складаємо повідомлення в масив
function makeNotifier() {
  const log = [];
  return {
    log,
    send(playerId, type, payload) {
      log.push({ playerId, type, payload });
    },
    last(playerId, type) {
      return [...log].reverse().find((m) => m.playerId === playerId && (!type || m.type === type));
    },
    count(type) {
      return log.filter((m) => m.type === type).length;
    },
  };
}

async function setup({ grace = 0, maxPieces = 3, moveLimit = 60 } = {}) {
  const store = new MemoryStore();
  const players = new MemoryPlayerRepository(store);
  const matches = new MemoryMatchRepository(store);
  const notifier = makeNotifier();
  const gm = new GameManager({
    matchRepository: matches,
    playerRepository: players,
    notifier,
    logic: new GameLogic({ forbidCenterFirstMove: true }),
    reconnectGraceMs: grace,
    maxPieces,
    moveLimit,
    logger: silent,
  });
  const mm = new MatchmakingService(gm);
  const alice = await players.upsertByGoogleId({ googleId: 'a', username: 'Alice', email: 'a@x' });
  const bob = await players.upsertByGoogleId({ googleId: 'b', username: 'Bob', email: 'b@x' });
  return { store, players, matches, notifier, gm, mm, alice, bob };
}

// X збирає ряд по осі X
const X_WINS = [
  ['X', 0, 0, 0],
  ['O', 0, 2, 2],
  ['X', 1, 0, 0],
  ['O', 1, 2, 2],
  ['X', 2, 0, 0],
];

test('T11. Швидка гра: двоє в черзі → партія, X дістається тому, хто чекав довше', async () => {
  const { mm, gm, notifier, alice, bob } = await setup();
  const r1 = await mm.joinQueue(alice);
  assert.equal(r1.value.waiting, true);
  assert.ok(notifier.last(alice.id, 'queue:waiting'));
  const r2 = await mm.joinQueue(bob);
  assert.ok(r2.success);
  const s = notifier.last(alice.id, 'match:start').payload;
  assert.equal(s.yourSymbol, 'X');
  assert.equal(s.yourTurn, true);
  assert.equal(notifier.last(bob.id, 'match:start').payload.yourSymbol, 'O');
  assert.equal(gm.matches.size, 1);
});

test('T12. Повна партія: виграш X, запис у БД, оновлення рейтингу й статистики', async () => {
  const { mm, gm, notifier, players, matches, store, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  for (const [sym, x, y, z] of X_WINS) {
    const r = await gm.processMove(sym === 'X' ? alice.id : bob.id, { x, y, z });
    assert.ok(r.success, `хід ${sym} (${x},${y},${z}) відхилено: ${r.message}`);
  }
  const end = notifier.last(bob.id, 'match:end').payload;
  assert.equal(end.status, 'Finished');
  assert.equal(end.winnerId, alice.id);
  assert.equal(end.endReason, 'win');
  assert.deepEqual(end.winningLine.map((c) => c.join('')).sort(), ['000', '100', '200']);
  assert.equal(store.moves.length, 5, 'усі ходи збережено');
  assert.equal((await players.findById(alice.id)).rating, 1016);
  assert.equal((await players.findById(bob.id)).rating, 984);
  assert.deepEqual(await players.stats(alice.id), { total: 1, wins: 1, draws: 0, losses: 0 });
  assert.equal((await matches.history(bob.id))[0].result, 'loss');
  assert.equal(gm.matches.size, 0, "партію прибрано з пам'яті");
  assert.equal(gm.isBusy(alice.id), false);
});

test('T13. Хід поза чергою відхиляється (NOT_YOUR_TURN), стан не змінюється', async () => {
  const { mm, gm, store, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const r = await gm.processMove(bob.id, { x: 0, y: 0, z: 0 });
  assert.equal(r.code, ErrorCodes.NOT_YOUR_TURN);
  assert.equal(store.moves.length, 0);
});

test('T14. Хід у зайняту клітинку відхиляється (CELL_OCCUPIED)', async () => {
  const { mm, gm, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await gm.processMove(alice.id, { x: 0, y: 0, z: 0 });
  const r = await gm.processMove(bob.id, { x: 0, y: 0, z: 0 });
  assert.equal(r.code, ErrorCodes.CELL_OCCUPIED);
  assert.equal(gm.getMatchOf(bob.id).turn, 'O', 'черга не перейшла');
});

test('T15. Одночасні запити одного гравця обробляються послідовно — зараховано лише один хід', async () => {
  const { mm, gm, store, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const results = await Promise.all([
    gm.processMove(alice.id, { x: 0, y: 0, z: 0 }),
    gm.processMove(alice.id, { x: 2, y: 2, z: 2 }),
  ]);
  assert.equal(results.filter((r) => r.success).length, 1);
  assert.equal(results.find((r) => !r.success).code, ErrorCodes.NOT_YOUR_TURN);
  assert.equal(store.moves.length, 1);
});

test("T16. Розрив з'єднання в активній грі → технічна поразка (без очікування)", async () => {
  const { mm, gm, notifier, players, alice, bob } = await setup({ grace: 0 });
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await mm.handleDisconnect(alice.id);
  const end = notifier.last(bob.id, 'match:end').payload;
  assert.equal(end.winnerId, bob.id);
  assert.equal(end.endReason, 'disconnect');
  assert.equal((await players.findById(bob.id)).rating, 1016);
  assert.equal(gm.matches.size, 0);
});

test('T17. Повернення в межах часу очікування зберігає партію', async () => {
  const { mm, gm, notifier, alice, bob } = await setup({ grace: 200 });
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await gm.processMove(alice.id, { x: 0, y: 0, z: 0 });
  await mm.handleDisconnect(bob.id);
  assert.ok(notifier.last(alice.id, 'opponent:disconnected'));
  await gm.handleConnect(bob.id);
  assert.ok(notifier.last(alice.id, 'opponent:reconnected'));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(notifier.count('match:end'), 0, 'технічної поразки немає');
  const r = await gm.processMove(bob.id, { x: 2, y: 2, z: 2 });
  assert.ok(r.success, 'гра триває');
});

test('T18. Якщо гравець не повернувся вчасно — технічна поразка після таймауту', async () => {
  const { mm, notifier, alice, bob } = await setup({ grace: 100 });
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await mm.handleDisconnect(bob.id);
  assert.equal(notifier.count('match:end'), 0);
  await new Promise((r) => setTimeout(r, 200));
  const end = notifier.last(alice.id, 'match:end').payload;
  assert.equal(end.winnerId, alice.id);
  assert.equal(end.endReason, 'disconnect');
});

test('T19. Кімната за кодом: створення, приєднання, заборона власної кімнати й невірного коду', async () => {
  const { mm, gm, notifier, players, alice, bob } = await setup();
  await mm.createRoom(alice);
  const { code } = notifier.last(alice.id, 'room:created').payload;
  assert.match(code, /^[A-Z2-9]{6}$/);
  assert.equal((await mm.joinRoom(alice, code)).code, ErrorCodes.OWN_ROOM);
  assert.equal((await mm.joinRoom(bob, 'ZZZZZZ')).code, ErrorCodes.ROOM_NOT_FOUND);
  const r = await mm.joinRoom(bob, code.toLowerCase());
  assert.ok(r.success, 'код не чутливий до регістру');
  assert.ok(notifier.last(bob.id, 'match:start'));
  const carol = await players.upsertByGoogleId({ googleId: 'c', username: 'Carol', email: 'c@x' });
  assert.equal((await mm.joinRoom(carol, code)).code, ErrorCodes.ROOM_NOT_FOUND, 'кімната вже зайнята');
  assert.equal(gm.rooms.size, 0);
});

test('T20. Вихід із кімнати очікування скасовує її; повторна черга заборонена, поки гравець у грі', async () => {
  const { mm, gm, store, notifier, alice, bob } = await setup();
  await mm.createRoom(alice);
  assert.equal((await mm.joinQueue(alice)).code, ErrorCodes.ALREADY_IN_MATCH);
  await gm.leave(alice.id);
  assert.ok(notifier.last(alice.id, 'match:canceled'));
  assert.equal([...store.matches.values()][0].status, 'Canceled');
  assert.ok((await mm.joinQueue(alice)).success, 'після скасування можна грати знову');
  assert.ok((await mm.joinQueue(bob)).success);
});

test('T21. Здача в активній грі — перемога суперника', async () => {
  const { mm, gm, notifier, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await gm.leave(bob.id);
  const end = notifier.last(alice.id, 'match:end').payload;
  assert.equal(end.winnerId, alice.id);
  assert.equal(end.endReason, 'surrender');
});

test('T22. Нічия (класичні правила): усі клітинки заповнені без лінії → winnerId = null, рейтинги без змін', async () => {
  const { mm, gm, notifier, players, alice, bob } = await setup({ maxPieces: 0, moveLimit: 0 });
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const match = gm.getMatchOf(alice.id);
  // справжня нічия на 3x3x3 неможлива, тому заповнюємо поле вручну й вимикаємо перевірку виграшу
  for (let i = 0; i < 26; i++) match.board.cells[i] = i % 2 ? 'X' : 'O';
  match.board.filled = 26;
  const original = GameLogic.findWinningLine;
  GameLogic.findWinningLine = () => null;
  try {
    const r = await gm.processMove(alice.id, { x: 2, y: 2, z: 2 });
    assert.ok(r.success);
  } finally {
    GameLogic.findWinningLine = original;
  }
  const end = notifier.last(bob.id, 'match:end').payload;
  assert.equal(end.winnerId, null);
  assert.equal(end.endReason, 'draw');
  assert.equal((await players.findById(alice.id)).rating, 1000);
});

test('T30. Збій БД під час фіксації результату не «заморожує» гравців у партії', async () => {
  const { mm, gm, matches, notifier, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  matches.finish = async () => {
    throw new Error('db down');
  };
  await gm.leave(bob.id);
  const end = notifier.last(alice.id, 'match:end').payload;
  assert.equal(end.winnerId, alice.id);
  assert.equal(end.ratingChanges, null, 'рейтинг не показуємо, бо його не збережено');
  assert.equal(gm.isBusy(alice.id), false);
  assert.equal(gm.isBusy(bob.id), false);
});

async function play(gm, ids, moves) {
  for (const [sym, x, y, z] of moves) {
    const r = await gm.processMove(ids[sym], { x, y, z });
    assert.ok(r.success, `хід ${sym}(${x},${y},${z}) відхилено: ${r.message}`);
  }
}

test('T31. Ліміт 3 фігури: четвертий хід прибирає найстарішу фігуру гравця', async () => {
  const { mm, gm, notifier, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const ids = { X: alice.id, O: bob.id };
  await play(gm, ids, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 2, 0, 1],
    ['O', 0, 2, 1],
    ['X', 1, 2, 0],
    ['O', 2, 1, 0],
  ]);
  let s = notifier.last(alice.id, 'match:state').payload;
  assert.deepEqual(s.nextToVanish.X, [0, 0, 0], 'наступною зникне перша фігура X');
  await play(gm, ids, [['X', 0, 1, 2]]);
  s = notifier.last(alice.id, 'match:state').payload;
  assert.equal(s.board[0], null, 'клітинка (0,0,0) звільнилась');
  assert.deepEqual(s.lastMove.removed, [0, 0, 0]);
  assert.equal(s.pieces.X.length, 3);
  assert.deepEqual(s.pieces.X[0], [2, 0, 1], 'тепер найстаріша — друга фігура');
  assert.equal(s.board.filter((v) => v === 'X').length, 3);
});

test('T32. Не можна поставити фігуру на свою найстарішу (вона ще на полі)', async () => {
  const { mm, gm, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const ids = { X: alice.id, O: bob.id };
  await play(gm, ids, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 2, 0, 1],
    ['O', 0, 2, 1],
    ['X', 1, 2, 0],
    ['O', 2, 1, 0],
  ]);
  const r = await gm.processMove(alice.id, { x: 0, y: 0, z: 0 });
  assert.equal(r.code, ErrorCodes.CELL_OCCUPIED);
});

test('T33. Звільнену клітинку може зайняти суперник', async () => {
  const { mm, gm, notifier, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const ids = { X: alice.id, O: bob.id };
  await play(gm, ids, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 2, 0, 1],
    ['O', 0, 2, 1],
    ['X', 1, 2, 0],
    ['O', 2, 1, 0],
    ['X', 0, 1, 2],
  ]);
  await play(gm, ids, [['O', 0, 0, 0]]);
  const s = notifier.last(bob.id, 'match:state').payload;
  assert.equal(s.board[0], 'O');
  assert.deepEqual(s.lastMove.removed, [2, 2, 2], 'у O теж зникла найстаріша');
});

test('T34. Перемога рахується лише за фігурами на полі: зникла фігура лінію не утворює', async () => {
  const { mm, gm, notifier, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const ids = { X: alice.id, O: bob.id };
  await play(gm, ids, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 1, 0, 0],
    ['O', 0, 2, 2],
    ['X', 0, 2, 0],
    ['O', 1, 1, 2],
    ['X', 2, 2, 0], // (0,0,0) зник
    ['O', 1, 2, 1],
    ['X', 2, 0, 0], // (1,0,0) зник; на полі X: (0,2,0),(2,2,0),(2,0,0) — лінії немає
  ]);
  assert.equal(notifier.count('match:end'), 0, 'перемоги немає');
  const s = notifier.last(alice.id, 'match:state').payload;
  assert.deepEqual(s.pieces.X, [
    [0, 2, 0],
    [2, 2, 0],
    [2, 0, 0],
  ]);
});

test('T35. Перемога з лімітом фігур: лінія з трьох фігур, що одночасно на полі', async () => {
  const { mm, gm, notifier, alice, bob } = await setup();
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const ids = { X: alice.id, O: bob.id };
  await play(gm, ids, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 0, 2, 2],
    ['O', 1, 1, 2],
    ['X', 0, 1, 0],
    ['O', 2, 1, 2],
    ['X', 0, 0, 1], // (0,0,0) зник; X: (0,2,2),(0,1,0),(0,0,1)
    ['O', 0, 0, 2],
    ['X', 0, 1, 1], // (0,2,2) зник; X: (0,1,0),(0,0,1),(0,1,1)
    ['O', 1, 2, 2],
    ['X', 0, 2, 1], // (0,1,0) зник; X: (0,0,1),(0,1,1),(0,2,1) — лінія вздовж y
  ]);
  const end = notifier.last(alice.id, 'match:end').payload;
  assert.equal(end.winnerId, alice.id);
  assert.deepEqual(end.winningLine.map((c) => c.join('')).sort(), ['001', '011', '021']);
});

test('T36. Ліміт ходів: після MOVE_LIMIT ходів без переможця — нічия', async () => {
  const { mm, gm, notifier, players, alice, bob } = await setup({ moveLimit: 4 });
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await play(gm, { X: alice.id, O: bob.id }, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 2, 0, 1],
    ['O', 0, 2, 1],
  ]);
  const end = notifier.last(bob.id, 'match:end').payload;
  assert.equal(end.winnerId, null);
  assert.equal(end.endReason, 'draw');
  assert.equal(end.moveCount, 4);
  assert.equal((await players.findById(alice.id)).rating, 1000);
});

test('T37. Класичні правила (MAX_PIECES=0): фігури не зникають', async () => {
  const { mm, gm, notifier, alice, bob } = await setup({ maxPieces: 0 });
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await play(gm, { X: alice.id, O: bob.id }, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 2, 0, 1],
    ['O', 0, 2, 1],
    ['X', 1, 2, 0],
    ['O', 2, 1, 0],
    ['X', 0, 1, 2],
  ]);
  const s = notifier.last(alice.id, 'match:state').payload;
  assert.equal(s.board[0], 'X');
  assert.equal(s.lastMove.removed, null);
  assert.equal(s.nextToVanish.X, null);
});

test('T38. Черги режимів окремі: гравці різних режимів не потрапляють в одну партію', async () => {
  const { mm, gm, notifier, players, alice, bob } = await setup();
  await mm.joinQueue(alice, 'classic');
  await mm.joinQueue(bob, 'pieces3');
  assert.equal(gm.matches.size, 0, 'партію не створено');
  const carol = await players.upsertByGoogleId({ googleId: 'c', username: 'Carol', email: 'c@x' });
  await mm.joinQueue(carol, 'classic');
  const s = notifier.last(carol.id, 'match:start').payload;
  assert.equal(s.rules.mode, 'classic');
  assert.equal(s.rules.maxPieces, 0);
  assert.equal(s.rules.ranked, false);
  assert.ok(
    s.players.some((p) => p.id === alice.id),
    'Carol грає з Alice, а не з Bob',
  );
  assert.ok(mm.isQueued(bob.id), 'Bob далі чекає у своїй черзі');
});

test('T39. Класика: перемога записується, але рейтинг не змінюється', async () => {
  const { mm, gm, notifier, players, matches, store, alice, bob } = await setup();
  await mm.joinQueue(alice, 'classic');
  await mm.joinQueue(bob, 'classic');
  await play(
    gm,
    { X: alice.id, O: bob.id },
    X_WINS.map(([s, x, y, z]) => [s, x, y, z]),
  );
  const end = notifier.last(alice.id, 'match:end').payload;
  assert.equal(end.winnerId, alice.id);
  assert.equal(end.ratingChanges, null);
  assert.equal((await players.findById(alice.id)).rating, 1000);
  assert.equal((await players.findById(bob.id)).rating, 1000);
  assert.equal([...store.matches.values()][0].mode, 'classic');
  assert.equal((await matches.history(alice.id))[0].mode, 'classic');
  assert.equal((await players.stats(alice.id)).wins, 1, 'у статистиці перемога рахується');
});

test("T40. Кімната запам'ятовує режим творця", async () => {
  const { mm, notifier, alice, bob } = await setup();
  await mm.createRoom(alice, 'classic');
  const { code, mode } = notifier.last(alice.id, 'room:created').payload;
  assert.equal(mode, 'classic');
  await mm.joinRoom(bob, code);
  assert.equal(notifier.last(bob.id, 'match:start').payload.rules.mode, 'classic');
});

test('T41. Невідомий режим відхиляється (UNKNOWN_MODE)', async () => {
  const { mm, alice } = await setup();
  assert.equal((await mm.joinQueue(alice, 'chess')).code, ErrorCodes.UNKNOWN_MODE);
  assert.equal((await mm.createRoom(alice, '__proto__')).code, ErrorCodes.UNKNOWN_MODE);
  assert.equal(mm.isBusy(alice.id), false);
});

test('T42. Вихід із черги прибирає гравця з черги будь-якого режиму', async () => {
  const { mm, alice } = await setup();
  await mm.joinQueue(alice, 'classic');
  assert.ok(mm.isQueued(alice.id));
  mm.leaveQueue(alice.id);
  assert.equal(mm.isQueued(alice.id), false);
});

async function setupTimer(turnTimeMs) {
  const ctx = await setup();
  const { buildModes } = require('../src/domain/GameModes');
  ctx.gm.modes = buildModes({ maxPieces: 3, moveLimit: 60, turnTimeMs });
  return ctx;
}

test('T43. Таймер: гравець не встиг походити → технічна поразка, рейтинг змінюється', async () => {
  const { mm, notifier, players, alice, bob } = await setupTimer(80);
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  const start = notifier.last(alice.id, 'match:start').payload;
  assert.ok(start.turnRemainingMs > 0 && start.turnRemainingMs <= 80, 'клієнт отримує залишок часу');
  await new Promise((r) => setTimeout(r, 150));
  const end = notifier.last(bob.id, 'match:end').payload;
  assert.equal(end.winnerId, bob.id, 'X не походив — виграє O');
  assert.equal(end.endReason, 'timeout');
  assert.equal(end.turnRemainingMs, null);
  assert.equal((await players.findById(bob.id)).rating, 1016);
});

test('T44. Таймер: кожен хід перезапускає відлік для суперника', async () => {
  const { mm, gm, notifier, alice, bob } = await setupTimer(120);
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  for (const [id, x] of [
    [alice.id, 0],
    [bob.id, 1],
    [alice.id, 2],
    [bob.id, 0],
  ]) {
    await new Promise((r) => setTimeout(r, 70));
    assert.ok((await gm.processMove(id, { x, y: id === alice.id ? 0 : 2, z: 0 })).success);
  }
  assert.equal(notifier.count('match:end'), 0, 'загалом минуло 280 мс, але кожен хід вчасно');
  await new Promise((r) => setTimeout(r, 200));
  const end = notifier.last(alice.id, 'match:end').payload;
  assert.equal(end.endReason, 'timeout');
  assert.equal(end.winnerId, bob.id, 'не встиг той, чия була черга (X)');
});

test('T45. Таймер вимкнено (0): партія не завершується сама', async () => {
  const { mm, notifier, alice, bob } = await setupTimer(0);
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  assert.equal(notifier.last(alice.id, 'match:start').payload.turnRemainingMs, null);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(notifier.count('match:end'), 0);
});

test('T46. Таймер зупиняється, коли партія закінчилась раніше (здача)', async () => {
  const { mm, gm, notifier, alice, bob } = await setupTimer(80);
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await gm.leave(alice.id);
  assert.equal(gm.turnTimers.size, 0);
  await new Promise((r) => setTimeout(r, 150));
  const ends = notifier.log.filter((m) => m.playerId === alice.id && m.type === 'match:end');
  assert.equal(ends.length, 1, 'другого завершення за таймаутом немає');
  assert.equal(ends[0].payload.endReason, 'surrender');
});

// --- перезапуск сервера

// новий GameManager над тим самим сховищем — як сервер після перезапуску
function restart(ctx, { grace = 200 } = {}) {
  const notifier = makeNotifier();
  const gm = new GameManager({
    matchRepository: ctx.matches,
    playerRepository: ctx.players,
    notifier,
    logic: new GameLogic(),
    reconnectGraceMs: grace,
    logger: silent,
  });
  return { gm, mm: new MatchmakingService(gm), notifier };
}

test('T47. Перезапуск: активна партія відновлюється з бази разом із зниклими фігурами', async () => {
  const ctx = await setup();
  const { mm, gm, alice, bob } = ctx;
  await mm.joinQueue(alice);
  await mm.joinQueue(bob);
  await play(gm, { X: alice.id, O: bob.id }, [
    ['X', 0, 0, 0],
    ['O', 2, 2, 2],
    ['X', 2, 0, 1],
    ['O', 0, 2, 1],
    ['X', 1, 2, 0],
    ['O', 2, 1, 0],
    ['X', 0, 1, 2],
  ]);
  const before = gm.getMatchOf(alice.id).toStateDto(alice.id);
  await gm.shutdown();

  const after = restart(ctx);
  assert.equal(await after.gm.restoreActive(), 1);
  const s = after.gm.getMatchOf(alice.id).toStateDto(alice.id);
  assert.deepEqual(s.board, before.board, 'поле те саме, (0,0,0) порожня');
  assert.deepEqual(s.pieces, before.pieces);
  assert.equal(s.turn, 'O');
  assert.equal(s.moveCount, 7);

  // гравці перепідключаються й грають далі
  await after.gm.handleConnect(alice.id);
  await after.gm.handleConnect(bob.id);
  assert.ok((await after.gm.processMove(bob.id, { x: 1, y: 1, z: 1 })).success);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(after.notifier.count('match:end'), 0, 'обидва повернулись — технічної поразки немає');
});

test('T48. Перезапуск: хто не повернувся — програє; якщо не повернувся ніхто — партію скасовано', async () => {
  const ctx = await setup();
  await ctx.mm.joinQueue(ctx.alice);
  await ctx.mm.joinQueue(ctx.bob);
  await ctx.gm.shutdown();
  const one = restart(ctx, { grace: 60 });
  await one.gm.restoreActive();
  await one.gm.handleConnect(ctx.alice.id);
  await new Promise((r) => setTimeout(r, 120));
  const end = one.notifier.last(ctx.alice.id, 'match:end').payload;
  assert.equal(end.winnerId, ctx.alice.id);
  assert.equal(end.endReason, 'disconnect');

  const ctx2 = await setup();
  await ctx2.mm.joinQueue(ctx2.alice);
  await ctx2.mm.joinQueue(ctx2.bob);
  await ctx2.gm.shutdown();
  const none = restart(ctx2, { grace: 60 });
  await none.gm.restoreActive();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal([...ctx2.store.matches.values()][0].status, 'Canceled');
  assert.equal(none.gm.matches.size, 0);
});

test('T49. Зупинка сервера: активні партії лишаються, кімнати очікування скасовуються', async () => {
  const ctx = await setup();
  const carol = await ctx.players.upsertByGoogleId({ googleId: 'c', username: 'Carol', email: 'c@x' });
  await ctx.mm.joinQueue(ctx.alice);
  await ctx.mm.joinQueue(ctx.bob);
  await ctx.mm.createRoom(carol);
  await ctx.gm.shutdown();
  await ctx.mm.handleDisconnect(ctx.alice.id); // сокети закриваються вже після shutdown
  const statuses = [...ctx.store.matches.values()].map((m) => m.status).sort();
  assert.deepEqual(statuses, ['Active', 'Canceled']);
});
