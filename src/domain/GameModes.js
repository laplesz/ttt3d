'use strict';
/**
 * Пакет «Об'єкти предметної області». Режими гри.
 *
 * Режим — це набір правил, який фіксується для партії під час її створення:
 *   maxPieces — скільки фігур одного гравця може бути на полі (0 — без обмеження);
 *   moveLimit — після скількох ходів без переможця нічия (0 — без обмеження);
 *   ranked    — чи змінює партія рейтинг гравців.
 *
 * «Три фігури» — основний (рейтинговий) режим. «Класика» — товариські партії за звичними
 * правилами: у них перший гравець, що займе центр, виграє примусово, тому рейтинг тут не рахується.
 */
const ModeId = Object.freeze({
  ThreePieces: 'pieces3',
  Classic: 'classic',
});

const DEFAULT_MODE = ModeId.ThreePieces;

/**
 * @param {{maxPieces?: number, moveLimit?: number}} main налаштування основного режиму (з .env)
 * @returns {Readonly<Record<string, {id, title, description, maxPieces, moveLimit, ranked}>>}
 */
function buildModes({ maxPieces = 3, moveLimit = 60 } = {}) {
  return Object.freeze({
    [ModeId.ThreePieces]: Object.freeze({
      id: ModeId.ThreePieces,
      title: 'Три фігури',
      description: maxPieces > 0
        ? `У кожного на полі не більше ${maxPieces} фігур: новий хід прибирає вашу найстарішу.`
          + (moveLimit > 0 ? ` Нічия після ${moveLimit} ходів.` : '') + ' Змінює рейтинг.'
        : 'Основний режим. Змінює рейтинг.',
      maxPieces,
      moveLimit,
      ranked: true,
    }),
    [ModeId.Classic]: Object.freeze({
      id: ModeId.Classic,
      title: 'Класика',
      description: 'Звичайні правила: фігури не зникають, гра до заповнення поля. Товариська партія — рейтинг не змінюється.',
      maxPieces: 0,
      moveLimit: 0,
      ranked: false,
    }),
  });
}

module.exports = { ModeId, DEFAULT_MODE, buildModes };
