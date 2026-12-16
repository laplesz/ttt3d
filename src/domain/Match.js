'use strict';
/**
 * Пакет «Об'єкти предметної області».
 * Ігрова партія (сесія). Композиція: Match володіє Board3D та списком ходів (ЛР №3, рис. 5).
 * Агрегація: Match лише посилається на двох гравців (Player живуть у БД незалежно).
 *
 * Стани (ЛР №3, рис. 6): Waiting → Active (хід X ⇄ хід O) → Finished | Canceled.
 *
 * Правило ліміту фігур (rules.maxPieces): у кожного гравця на полі одночасно не більше N фігур.
 * Хід понад ліміт ставить нову фігуру і прибирає власну найстарішу. Перемогу рахують лише
 * за фігурами, що лишилися на полі. maxPieces = 0 — класичні правила без ліміту.
 * Ліміт ходів (rules.moveLimit): після стількох ходів без переможця — нічия (0 — без ліміту).
 */
const { Board3D } = require('./Board3D');

const MatchStatus = Object.freeze({
  Waiting: 'Waiting',
  Active: 'Active',
  Finished: 'Finished',
  Canceled: 'Canceled',
});

/** Причини завершення партії. */
const EndReason = Object.freeze({
  Win: 'win',
  Draw: 'draw',              // поле заповнене (класичні правила) або вичерпано ліміт ходів
  Disconnect: 'disconnect',  // технічна поразка через розрив з'єднання
  Surrender: 'surrender',    // гравець вийшов з партії
  Timeout: 'timeout',        // технічна поразка: гравець не встиг походити
  Canceled: 'canceled',      // кімнату скасовано до початку гри
});

class Match {
  /**
   * @param {{id: string, code?: string|null, createdAt?: Date}} data
   */
  constructor({ id, code = null, createdAt = new Date(), rules = {} }) {
    this.id = id;
    this.code = code;             // код приватної кімнати (null для швидкої гри)
    this.status = MatchStatus.Waiting;
    this.createdAt = createdAt;
    this.endedAt = null;
    this.rules = {
      mode: rules.id ?? rules.mode ?? 'pieces3',
      maxPieces: rules.maxPieces ?? 3,
      moveLimit: rules.moveLimit ?? 60,
      ranked: rules.ranked ?? true,
      turnTimeMs: rules.turnTimeMs ?? 0,
    };
    /** Момент (мс, годинник сервера), до якого поточний гравець має походити; null — таймера немає. */
    this.turnDeadline = null;
    this.board = new Board3D();
    this.moves = [];              // {playerId, x, y, z, symbol, removed, at}
    /** Фігури кожного гравця на полі, від найстарішої до найновішої: [[x,y,z], ...] */
    this.pieces = { X: [], O: [] };
    /** @type {{id:string, username:string, rating:number, symbol:'X'|'O', connected:boolean}[]} */
    this.players = [];
    this.turn = 'X';              // символ гравця, який ходить
    this.winnerId = null;
    this.winningLine = null;
    this.endReason = null;
    this.ratingChanges = null;    // {playerId: {before, after}}
  }

  isFull() {
    return this.players.length === 2;
  }

  hasPlayer(playerId) {
    return this.players.some((p) => p.id === playerId);
  }

  getPlayer(playerId) {
    return this.players.find((p) => p.id === playerId) || null;
  }

  opponentOf(playerId) {
    return this.players.find((p) => p.id !== playerId) || null;
  }

  /** Перший гравець грає хрестиками (X), другий — нуликами (O). Хрестики ходять першими. */
  addPlayer(player) {
    if (this.isFull()) throw new Error('match is full');
    const symbol = this.players.length === 0 ? 'X' : 'O';
    this.players.push({
      id: player.id,
      username: player.username,
      rating: player.rating,
      symbol,
      connected: true,
    });
    return symbol;
  }

  start() {
    this.status = MatchStatus.Active;
    this.turn = 'X';
  }

  currentPlayer() {
    return this.players.find((p) => p.symbol === this.turn) || null;
  }

  /**
   * Ставить фігуру гравця. Якщо після цього фігур більше за ліміт — прибирає найстарішу.
   * @returns {{x,y,z,symbol,removed: number[]|null}}
   */
  applyMove(playerId, x, y, z) {
    const p = this.getPlayer(playerId);
    this.board.set(x, y, z, p.symbol);
    const mine = this.pieces[p.symbol];
    mine.push([x, y, z]);
    let removed = null;
    if (this.rules.maxPieces > 0 && mine.length > this.rules.maxPieces) {
      removed = mine.shift();
      this.board.clear(...removed);
    }
    const move = { playerId, x, y, z, symbol: p.symbol, removed, at: new Date() };
    this.moves.push(move);
    return move;
  }

  /** Фігура, яка зникне наступним ходом цього гравця (або null, якщо ліміт ще не досягнуто). */
  nextToVanish(symbol) {
    const mine = this.pieces[symbol];
    return this.rules.maxPieces > 0 && mine.length >= this.rules.maxPieces ? mine[0] : null;
  }

  moveLimitReached() {
    return this.rules.moveLimit > 0 && this.moves.length >= this.rules.moveLimit;
  }

  passTurn() {
    this.turn = this.turn === 'X' ? 'O' : 'X';
  }

  finish({ winnerId = null, reason, winningLine = null }) {
    this.status = MatchStatus.Finished;
    this.winnerId = winnerId;
    this.endReason = reason;
    this.winningLine = winningLine;
    this.endedAt = new Date();
  }

  cancel() {
    this.status = MatchStatus.Canceled;
    this.endReason = EndReason.Canceled;
    this.endedAt = new Date();
  }

  isOver() {
    return this.status === MatchStatus.Finished || this.status === MatchStatus.Canceled;
  }

  /** MatchStateDto — стан партії, який сервер розсилає клієнтам (пакет «Об'єкти передачі даних»). */
  toStateDto(forPlayerId) {
    const me = this.getPlayer(forPlayerId);
    const last = this.moves[this.moves.length - 1] || null;
    return {
      matchId: this.id,
      code: this.code,
      status: this.status,
      board: this.board.toArray(),
      turn: this.turn,
      yourSymbol: me ? me.symbol : null,
      yourTurn: this.status === MatchStatus.Active && !!me && me.symbol === this.turn,
      // Скільки мілісекунд лишилося на хід. Надсилаємо залишок, а не дедлайн: годинники клієнта
      // й сервера можуть розходитися, а залишок клієнт сам відрахує від свого «зараз».
      turnRemainingMs: this.status === MatchStatus.Active && this.turnDeadline !== null
        ? Math.max(0, this.turnDeadline - Date.now()) : null,
      players: this.players.map((p) => ({
        id: p.id, username: p.username, rating: p.rating, symbol: p.symbol, connected: p.connected,
      })),
      moveCount: this.moves.length,
      rules: { ...this.rules },
      pieces: { X: this.pieces.X.map((c) => [...c]), O: this.pieces.O.map((c) => [...c]) },
      nextToVanish: { X: this.nextToVanish('X'), O: this.nextToVanish('O') },
      lastMove: last ? { x: last.x, y: last.y, z: last.z, symbol: last.symbol, removed: last.removed } : null,
      winnerId: this.winnerId,
      winningLine: this.winningLine,
      endReason: this.endReason,
      ratingChanges: this.ratingChanges,
    };
  }
}

module.exports = { Match, MatchStatus, EndReason };
