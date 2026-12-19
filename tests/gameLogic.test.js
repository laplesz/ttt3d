'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GameLogic, WINNING_LINES } = require('../src/logic/GameLogic');
const { Board3D } = require('../src/domain/Board3D');
const { ErrorCodes } = require('../src/common/ServiceResult');
const Elo = require('../src/logic/Elo');

test('T1. Поле 4x4x4: рівно 76 виграшних ліній, усі різні й по 4 клітинки', () => {
  assert.equal(Board3D.SIZE, 4);
  assert.equal(WINNING_LINES.length, 76);
  const keys = new Set(
    WINNING_LINES.map((l) =>
      l
        .map((c) => Board3D.index(...c))
        .sort((a, b) => a - b)
        .join(),
    ),
  );
  assert.equal(keys.size, 76);
  for (const line of WINNING_LINES) assert.equal(line.length, 4);
});

test('T2. Розподіл ліній: 48 осьових, 24 діагоналі в шарах, 4 просторові діагоналі', () => {
  const kind = (line) => [0, 1, 2].filter((k) => line[0][k] !== line[3][k]).length; // скільки координат змінюється
  const counts = { 1: 0, 2: 0, 3: 0 };
  for (const l of WINNING_LINES) counts[kind(l)] += 1;
  assert.deepEqual(counts, { 1: 48, 2: 24, 3: 4 });
});

test('T3. Через кути й 8 внутрішніх клітинок проходить по 7 ліній, через решту — по 4', () => {
  const through = (x, y, z) =>
    WINNING_LINES.filter((l) => l.some((c) => c[0] === x && c[1] === y && c[2] === z)).length;
  assert.equal(through(0, 0, 0), 7);
  assert.equal(through(1, 1, 1), 7);
  assert.equal(through(1, 0, 0), 4);
  assert.equal(through(1, 1, 0), 4);
});

test('T4. Некоректні координати відхиляються (BAD_COORDS)', () => {
  const b = new Board3D();
  for (const [x, y, z] of [
    [4, 0, 0],
    [-1, 0, 0],
    [0, 0, 1.5],
    ['1', 0, 0],
    [null, 0, 0],
    [undefined, 1, 1],
  ]) {
    const r = GameLogic.validateMove(b, x, y, z);
    assert.equal(r.success, false);
    assert.equal(r.code, ErrorCodes.BAD_COORDS);
  }
  assert.equal(GameLogic.validateMove(b, 3, 3, 3).success, true);
});

test('T5. Хід у зайняту клітинку відхиляється (CELL_OCCUPIED)', () => {
  const b = new Board3D();
  b.set(0, 0, 0, 'X');
  assert.equal(GameLogic.validateMove(b, 0, 0, 0).code, ErrorCodes.CELL_OCCUPIED);
});

test('T7. Виграш визначається для кожної з 76 ліній, з будь-якої клітинки лінії', () => {
  for (const line of WINNING_LINES) {
    for (const last of line) {
      const b = new Board3D();
      for (const c of line) b.set(...c, 'O');
      assert.ok(GameLogic.findWinningLine(b, ...last), `лінія ${JSON.stringify(line)} не знайдена`);
    }
  }
});

test('T8. Три в ряд — ще не виграш; змішана лінія — теж ні', () => {
  const b = new Board3D();
  b.set(0, 0, 0, 'X');
  b.set(1, 0, 0, 'X');
  b.set(2, 0, 0, 'X');
  assert.equal(GameLogic.findWinningLine(b, 2, 0, 0), null);
  b.set(3, 0, 0, 'O');
  assert.equal(GameLogic.findWinningLine(b, 3, 0, 0), null);
});

test('T9. Нічия — коли заповнено всі 64 клітинки', () => {
  const b = new Board3D();
  assert.equal(GameLogic.isDraw(b), false);
  for (let i = 0; i < 64; i++) b.cells[i] = i % 2 ? 'X' : 'O';
  b.filled = 64;
  assert.equal(GameLogic.isDraw(b), true);
});

test('T10. Рейтинг Ело: рівні гравці, перемога дає +16 / −16; нічия — 0', () => {
  assert.deepEqual(Elo.update(1000, 1000, 1), [1016, 984]);
  assert.deepEqual(Elo.update(1000, 1000, 0.5), [1000, 1000]);
  const [a, b] = Elo.update(1200, 1000, 1);
  assert.ok(a - 1200 < 16, 'фаворит отримує менше');
  assert.equal(a + b, 2200, 'сума рейтингів зберігається');
});
