// Розмір поля приходить із сервера (/api/config); тут — перетворення координат у номер клітинки й назад.
export let N = 4;

export function setSize(n) {
  N = n;
}

export const idx = (x, y, z) => x + y * N + z * N * N;
export const coords = (i) => [i % N, Math.floor(i / N) % N, Math.floor(i / (N * N))];
