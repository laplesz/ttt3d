'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GameLogic, WINNING_LINES } = require('../src/logic/GameLogic');
const { Board3D } = require('../src/domain/Board3D');
const { ErrorCodes } = require('../src/common/ServiceResult');
const Elo = require('../src/logic/Elo');

test('T1. Існує рівно 49 виграшних ліній, усі різні й по 3 клітинки', () => {
  assert.equal(WINNING_LINES.length, 49);
  const keys = new Set(
    WINNING_LINES.map((l) =>
      l
        .map((c) => Board3D.index(...c))
        .sort((a, b) => a - b)
        .join(),
    ),
  );
  assert.equal(keys.size, 49);
  for (const line of WINNING_LINES) assert.equal(line.length, 3);
});

test('T2. Розподіл ліній: 27 осьових, 18 площинних діагоналей, 4 просторові діагоналі', () => {
  const kind = (line) => {
    const [a, , c] = line;
    return [0, 1, 2].filter((k) => a[k] !== c[k]).length; // скільки координат змінюється
  };
  const counts = { 1: 0, 2: 0, 3: 0 };
  for (const l of WINNING_LINES) counts[kind(l)] += 1;
  assert.deepEqual(counts, { 1: 27, 2: 18, 3: 4 });
});

test('T3. Через центр куба проходить 13 ліній, через кут — 7', () => {
  const through = (x, y, z) =>
    WINNING_LINES.filter((l) => l.some((c) => c[0] === x && c[1] === y && c[2] === z)).length;
  assert.equal(through(1, 1, 1), 13);
  assert.equal(through(0, 0, 0), 7);
});

test('T4. Некоректні координати відхиляються (BAD_COORDS)', () => {
  const logic = new GameLogic();
  const b = new Board3D();
  for (const [x, y, z] of [
    [3, 0, 0],
    [-1, 0, 0],
    [0, 0, 1.5],
    ['1', 0, 0],
    [null, 0, 0],
    [undefined, 1, 1],
  ]) {
    const r = logic.validateMove(b, x, y, z);
    assert.equal(r.success, false);
    assert.equal(r.code, ErrorCodes.BAD_COORDS);
  }
});

test('T5. Хід у зайняту клітинку відхиляється (CELL_OCCUPIED)', () => {
  const logic = new GameLogic();
  const b = new Board3D();
  b.set(0, 0, 0, 'X');
  const r = logic.validateMove(b, 0, 0, 0);
  assert.equal(r.code, ErrorCodes.CELL_OCCUPIED);
});

test('T6. Перший хід у центр заборонено, якщо правило увімкнене', () => {
  const b = new Board3D();
  assert.equal(
    new GameLogic({ forbidCenterFirstMove: true }).validateMove(b, 1, 1, 1).code,
    ErrorCodes.CENTER_FORBIDDEN,
  );
  assert.equal(new GameLogic({ forbidCenterFirstMove: false }).validateMove(b, 1, 1, 1).success, true);
  b.set(0, 0, 0, 'X');
  assert.equal(
    new GameLogic({ forbidCenterFirstMove: true }).validateMove(b, 1, 1, 1).success,
    true,
    'після першого ходу центр доступний',
  );
});

test('T7. Виграш визначається для кожної з 49 ліній', () => {
  for (const line of WINNING_LINES) {
    const b = new Board3D();
    for (const c of line) b.set(...c, 'O');
    const found = GameLogic.findWinningLine(b, ...line[1]);
    assert.ok(found, `лінія ${JSON.stringify(line)} не знайдена`);
  }
});

test('T8. Два символи в лінії або змішана лінія — не виграш', () => {
  const b = new Board3D();
  b.set(0, 0, 0, 'X');
  b.set(1, 0, 0, 'X');
  b.set(2, 0, 0, 'O');
  assert.equal(GameLogic.findWinningLine(b, 1, 0, 0), null);
  const b2 = new Board3D();
  b2.set(0, 0, 0, 'X');
  b2.set(1, 1, 1, 'X');
  assert.equal(GameLogic.findWinningLine(b2, 1, 1, 1), null);
});

test('T9. Нічия — коли заповнено всі 27 клітинок', () => {
  const b = new Board3D();
  assert.equal(GameLogic.isDraw(b), false);
  for (let i = 0; i < 27; i++) b.cells[i] = i % 2 ? 'X' : 'O';
  b.filled = 27;
  assert.equal(GameLogic.isDraw(b), true);
});

test('T10. Рейтинг Ело: рівні гравці, перемога дає +16 / −16; нічия — 0', () => {
  assert.deepEqual(Elo.update(1000, 1000, 1), [1016, 984]);
  assert.deepEqual(Elo.update(1000, 1000, 0.5), [1000, 1000]);
  const [a, b] = Elo.update(1200, 1000, 1);
  assert.ok(a - 1200 < 16, 'фаворит отримує менше');
  assert.equal(a + b, 2200, 'сума рейтингів зберігається');
});
