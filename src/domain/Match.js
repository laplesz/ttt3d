'use strict';
// Одна партія: поле, гравці, ходи. Статуси: Waiting -> Active -> Finished / Canceled.
const { Board3D } = require('./Board3D');

const MatchStatus = Object.freeze({
  Waiting: 'Waiting',
  Active: 'Active',
  Finished: 'Finished',
  Canceled: 'Canceled',
});

const EndReason = Object.freeze({
  Win: 'win',
  Draw: 'draw',
  Disconnect: 'disconnect',
  Surrender: 'surrender',
  Timeout: 'timeout',
  Canceled: 'canceled',
});

class Match {
  constructor({ id, code = null, createdAt = new Date(), rules = {} }) {
    this.id = id;
    this.code = code; // null, якщо це не кімната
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
    this.turnDeadline = null;
    this.board = new Board3D();
    this.moves = [];
    // фігури на полі, спочатку найстаріша
    this.pieces = { X: [], O: [] };
    this.players = [];
    this.turn = 'X';
    this.winnerId = null;
    this.winningLine = null;
    this.endReason = null;
    this.ratingChanges = null;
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

  // перший гравець отримує X і ходить першим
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

  // якщо фігур стало більше за ліміт, найстаріша зникає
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

  // те, що бачить клієнт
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
      // шлемо залишок, а не час закінчення — годинники клієнта й сервера можуть відрізнятись
      turnRemainingMs:
        this.status === MatchStatus.Active && this.turnDeadline !== null
          ? Math.max(0, this.turnDeadline - Date.now())
          : null,
      players: this.players.map((p) => ({
        id: p.id,
        username: p.username,
        rating: p.rating,
        symbol: p.symbol,
        connected: p.connected,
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
