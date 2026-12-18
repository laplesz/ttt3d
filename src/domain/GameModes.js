'use strict';
// Режими гри. 0 у maxPieces / moveLimit / turnTimeMs означає «без обмеження».
// У класиці той, хто перший займе центр, виграє, тому рейтинг там не рахуємо.
const ModeId = Object.freeze({
  ThreePieces: 'pieces3',
  Classic: 'classic',
});

const DEFAULT_MODE = ModeId.ThreePieces;

function buildModes({ maxPieces = 3, moveLimit = 60, turnTimeMs = 0 } = {}) {
  return Object.freeze({
    [ModeId.ThreePieces]: Object.freeze({
      id: ModeId.ThreePieces,
      title: 'Три фігури',
      description:
        maxPieces > 0
          ? `У кожного на полі не більше ${maxPieces} фігур: новий хід прибирає вашу найстарішу.` +
            (moveLimit > 0 ? ` Нічия після ${moveLimit} ходів.` : '') +
            ' Змінює рейтинг.'
          : 'Основний режим. Змінює рейтинг.',
      maxPieces,
      moveLimit,
      ranked: true,
      turnTimeMs,
    }),
    [ModeId.Classic]: Object.freeze({
      id: ModeId.Classic,
      title: 'Класика',
      description:
        'Звичайні правила: фігури не зникають, гра до заповнення поля. Товариська партія — рейтинг не змінюється.',
      maxPieces: 0,
      moveLimit: 0,
      ranked: false,
      turnTimeMs,
    }),
  });
}

module.exports = { ModeId, DEFAULT_MODE, buildModes };
