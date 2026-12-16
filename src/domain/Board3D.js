'use strict';
/**
 * Пакет «Об'єкти предметної області».
 * Тривимірне ігрове поле 3x3x3. Клітинка адресується координатами (x, y, z), кожна від 0 до 2.
 * Значення клітинки: null (вільна), 'X' або 'O'.
 */
const SIZE = 3;
const CELLS = SIZE * SIZE * SIZE; // 27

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

  /** Прибирає фігуру з клітинки (правило ліміту фігур). */
  clear(x, y, z) {
    const i = Board3D.index(x, y, z);
    if (this.cells[i] === null) throw new Error('cell already empty');
    this.cells[i] = null;
    this.filled -= 1;
  }

  isFull() {
    return this.filled === CELLS;
  }

  /** Копія стану для передачі клієнту (масив із 27 елементів). */
  toArray() {
    return this.cells.slice();
  }
}

Board3D.SIZE = SIZE;
Board3D.CELLS = CELLS;

module.exports = { Board3D };
