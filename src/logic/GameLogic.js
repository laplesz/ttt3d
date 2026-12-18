'use strict';
// Правила поля 3x3x3. Виграшних ліній 49: 27 по осях, 18 діагоналей у шарах, 4 через увесь куб.
const { Board3D } = require('../domain/Board3D');
const { ServiceResult, ErrorCodes } = require('../common/ServiceResult');
const t = require('../locale/uk');

const S = Board3D.SIZE;

// перебираємо всі напрямки й стартові клітинки, лишаємо лінії, що повністю влазять у куб
function buildWinningLines() {
  const lines = [];
  const seen = new Set();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        for (let x = 0; x < S; x++) {
          for (let y = 0; y < S; y++) {
            for (let z = 0; z < S; z++) {
              const cells = [];
              for (let k = 0; k < S; k++) {
                const cx = x + dx * k;
                const cy = y + dy * k;
                const cz = z + dz * k;
                if (!Board3D.inRange(cx) || !Board3D.inRange(cy) || !Board3D.inRange(cz)) break;
                cells.push([cx, cy, cz]);
              }
              if (cells.length !== S) continue;
              // одна й та сама лінія в обидва боки — рахуємо раз
              const key = cells
                .map((c) => Board3D.index(...c))
                .sort((a, b) => a - b)
                .join(',');
              if (seen.has(key)) continue;
              seen.add(key);
              lines.push(cells);
            }
          }
        }
      }
    }
  }
  return lines;
}

const WINNING_LINES = Object.freeze(buildWinningLines());

const CENTER = Object.freeze([1, 1, 1]);

class GameLogic {
  constructor(options = {}) {
    this.forbidCenterFirstMove = options.forbidCenterFirstMove ?? false;
  }

  static validateCoords(x, y, z) {
    if (![x, y, z].every(Board3D.inRange)) {
      return ServiceResult.fail(ErrorCodes.BAD_COORDS, t.BAD_COORDS);
    }
    return ServiceResult.ok();
  }

  // тільки правила поля; чия черга — перевіряє GameManager
  validateMove(board, x, y, z) {
    const coords = GameLogic.validateCoords(x, y, z);
    if (!coords.success) return coords;
    if (!board.isFree(x, y, z)) {
      return ServiceResult.fail(ErrorCodes.CELL_OCCUPIED, t.CELL_OCCUPIED);
    }
    if (this.forbidCenterFirstMove && board.filled === 0 && x === CENTER[0] && y === CENTER[1] && z === CENTER[2]) {
      return ServiceResult.fail(ErrorCodes.CENTER_FORBIDDEN, t.CENTER_FORBIDDEN);
    }
    return ServiceResult.ok();
  }

  // досить перевірити лінії через останній хід
  static findWinningLine(board, x, y, z) {
    const symbol = board.get(x, y, z);
    if (symbol === null) return null;
    for (const line of WINNING_LINES) {
      if (!line.some(([a, b, c]) => a === x && b === y && c === z)) continue;
      if (line.every(([a, b, c]) => board.get(a, b, c) === symbol)) return line;
    }
    return null;
  }

  static isDraw(board) {
    return board.isFull();
  }
}

module.exports = { GameLogic, WINNING_LINES, CENTER };
