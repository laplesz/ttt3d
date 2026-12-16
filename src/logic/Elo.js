'use strict';
/**
 * Розрахунок рейтингу Ело.
 * Очікуваний результат гравця A: E = 1 / (1 + 10^((Rb - Ra) / 400)).
 * Новий рейтинг: R' = R + K * (S - E), де S = 1 (перемога), 0.5 (нічия), 0 (поразка).
 */
function expected(ra, rb) {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

/**
 * @param {number} ra рейтинг гравця A
 * @param {number} rb рейтинг гравця B
 * @param {number} scoreA результат A: 1, 0.5 або 0
 * @param {number} k коефіцієнт K
 * @returns {[number, number]} нові рейтинги A та B
 */
function update(ra, rb, scoreA, k = 32) {
  const ea = expected(ra, rb);
  const delta = Math.round(k * (scoreA - ea));
  return [ra + delta, rb - delta];
}

module.exports = { expected, update };
