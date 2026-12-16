'use strict';
// Рейтинг Ело: R' = R + K * (S - E), S = 1 / 0.5 / 0
function expected(ra, rb) {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

function update(ra, rb, scoreA, k = 32) {
  const ea = expected(ra, rb);
  const delta = Math.round(k * (scoreA - ea));
  return [ra + delta, rb - delta];
}

module.exports = { expected, update };
