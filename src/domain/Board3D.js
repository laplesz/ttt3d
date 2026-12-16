'use strict';
// Поле 3x3x3. Клітинка: null, 'X' або 'O'.
const SIZE = 3;
const CELLS = SIZE * SIZE * SIZE;

class Board3D {
  constructor() {
    this.cells = new Array(CELLS).fill(null);
    this.filled = 0;
  }

  static index(x, y, z) {
    return x + y * SIZE + z * SIZE * SIZE;
  }

  static inRange(v) {
    return Number.isInteger(v) && v >= 0 && v < SIZE;
  }

  get(x, y, z) {
    return this.cells[Board3D.index(x, y, z)];
  }

  isFree(x, y, z) {
    return this.get(x, y, z) === null;
  }

  set(x, y, z, symbol) {
    const i = Board3D.index(x, y, z);
    if (this.cells[i] !== null) throw new Error('cell occupied');
    this.cells[i] = symbol;
    this.filled += 1;
  }

  clear(x, y, z) {
    const i = Board3D.index(x, y, z);
    if (this.cells[i] === null) throw new Error('cell already empty');
    this.cells[i] = null;
    this.filled -= 1;
  }

  isFull() {
    return this.filled === CELLS;
  }

  toArray() {
    return this.cells.slice();
  }
}

Board3D.SIZE = SIZE;
Board3D.CELLS = CELLS;

module.exports = { Board3D };
