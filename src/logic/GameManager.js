'use strict';
// Керує всіма активними партіями: ходи, таймери, завершення, відключення гравців.
// notifier.send(playerId, type, payload) — через нього шлемо події гравцям (це WebSocketController).
const { Match, MatchStatus, EndReason } = require('../domain/Match');
const { GameLogic } = require('./GameLogic');
const Elo = require('./Elo');

// у базі в кожної партії записано режим; зараз він один — куб 4x4x4
const CURRENT_MODE = 'cube4';
const { ServiceResult, ErrorCodes } = require('../common/ServiceResult');
const t = require('../locale/uk');

class GameManager {
  constructor({
    matchRepository,
    playerRepository,
    notifier,
    reconnectGraceMs = 15000,
    eloK = 32,
    turnTimeMs = 0,
    logger = console,
  }) {
    this.matchRepository = matchRepository;
    this.playerRepository = playerRepository;
    this.notifier = notifier;
    this.reconnectGraceMs = reconnectGraceMs;
    this.eloK = eloK;
    this.rules = { turnTimeMs };
    this.log = logger;

    this.matches = new Map(); // matchId -> Match
    this.playerMatch = new Map(); // playerId -> matchId
    this.rooms = new Map(); // код кімнати -> matchId
    this.disconnectTimers = new Map(); // playerId -> таймер
    this.locks = new Map(); // matchId -> Promise
    this.turnTimers = new Map(); // matchId -> таймер ходу
  }

  // події однієї партії обробляємо по черзі, інакше два ходи одночасно можуть зламати стан
  withLock(matchId, fn) {
    const prev = this.locks.get(matchId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => {});
    this.locks.set(matchId, tail);
    tail.then(() => {
      if (this.locks.get(matchId) === tail) this.locks.delete(matchId);
    });
    return next;
  }

  send(playerId, type, payload = {}) {
    this.notifier.send(playerId, type, payload);
  }

  broadcastState(match, type = 'match:state') {
    for (const p of match.players) this.send(p.id, type, match.toStateDto(p.id));
  }

  isBusy(playerId) {
    return this.playerMatch.has(playerId);
  }

  getMatchOf(playerId) {
    const id = this.playerMatch.get(playerId);
    return id ? this.matches.get(id) : null;
  }

  async createMatch(playerA, playerB) {
    const row = await this.matchRepository.createWaiting();
    const match = new Match({ id: row.id, createdAt: row.createdAt, rules: this.rules });
    for (const p of [playerA, playerB]) {
      const symbol = match.addPlayer(p);
      await this.matchRepository.addPlayer(match.id, p.id, symbol);
      this.playerMatch.set(p.id, match.id);
    }
    this.matches.set(match.id, match);
    await this.startMatch(match);
    return ServiceResult.ok(match);
  }

  async createRoom(player, code) {
    const row = await this.matchRepository.createWaiting();
    const match = new Match({ id: row.id, code, createdAt: row.createdAt, rules: this.rules });
    const symbol = match.addPlayer(player);
    await this.matchRepository.addPlayer(match.id, player.id, symbol);
    this.matches.set(match.id, match);
    this.playerMatch.set(player.id, match.id);
    this.rooms.set(code, match.id);
    this.send(player.id, 'room:created', { code, matchId: match.id });
    return ServiceResult.ok(match);
  }

  async joinRoom(player, code) {
    const matchId = this.rooms.get(
      String(code || '')
        .trim()
        .toUpperCase(),
    );
    const match = matchId && this.matches.get(matchId);
    if (!match || match.status !== MatchStatus.Waiting) {
      return ServiceResult.fail(ErrorCodes.ROOM_NOT_FOUND, t.ROOM_NOT_FOUND);
    }
    return this.withLock(match.id, async () => {
      if (match.hasPlayer(player.id)) return ServiceResult.fail(ErrorCodes.OWN_ROOM, t.OWN_ROOM);
      if (match.isFull() || match.status !== MatchStatus.Waiting) {
        return ServiceResult.fail(ErrorCodes.ROOM_FULL, t.ROOM_FULL);
      }
      const symbol = match.addPlayer(player);
      await this.matchRepository.addPlayer(match.id, player.id, symbol);
      this.playerMatch.set(player.id, match.id);
      this.rooms.delete(match.code);
      await this.startMatch(match);
      return ServiceResult.ok(match);
    });
  }

  async startMatch(match) {
    match.start();
    await this.matchRepository.activate(match.id);
    this.startTurnTimer(match);
    this.log.info?.(
      `[match ${match.id.slice(0, 8)}] start: ${match.players.map((p) => `${p.username}(${p.symbol})`).join(' vs ')}`,
    );
    this.broadcastState(match, 'match:start');
  }

  async processMove(playerId, move) {
    const match = this.getMatchOf(playerId);
    if (!match) return ServiceResult.fail(ErrorCodes.NOT_IN_MATCH, t.NOT_IN_MATCH);

    return this.withLock(match.id, async () => {
      if (match.status !== MatchStatus.Active) {
        return ServiceResult.fail(ErrorCodes.MATCH_NOT_ACTIVE, t.MATCH_NOT_ACTIVE);
      }
      const current = match.currentPlayer();
      if (!current || current.id !== playerId) {
        return ServiceResult.fail(ErrorCodes.NOT_YOUR_TURN, t.NOT_YOUR_TURN);
      }
      const { x, y, z } = move || {};
      const valid = GameLogic.validateMove(match.board, x, y, z);
      if (!valid.success) return valid;

      // спершу в базу, потім у пам'ять (зниклі фігури не пишемо, їх видно з порядку ходів)
      await this.matchRepository.saveMove(match.id, playerId, { x, y, z }, match.moves.length + 1);
      match.applyMove(playerId, x, y, z);

      // перевіряємо вже після того, як стара фігура зникла
      const line = GameLogic.findWinningLine(match.board, x, y, z);
      if (line) {
        await this.finishMatch(match, { winnerId: playerId, reason: EndReason.Win, winningLine: line });
      } else if (GameLogic.isDraw(match.board)) {
        await this.finishMatch(match, { winnerId: null, reason: EndReason.Draw });
      } else {
        match.passTurn();
        this.startTurnTimer(match);
        this.broadcastState(match);
      }
      return ServiceResult.ok(match.toStateDto(playerId));
    });
  }

  // час рахує тільки сервер, клієнт лише показує залишок
  startTurnTimer(match) {
    this.clearTurnTimer(match);
    const ms = match.rules.turnTimeMs;
    if (!ms) return;
    match.turnDeadline = Date.now() + ms;
    const movesAtStart = match.moves.length;
    const timer = setTimeout(() => {
      this.turnTimers.delete(match.id);
      this.withLock(match.id, async () => {
        if (match.status !== MatchStatus.Active || match.moves.length !== movesAtStart) return;
        const late = match.currentPlayer();
        const opp = match.opponentOf(late.id);
        this.log.info?.(`[match ${match.id.slice(0, 8)}] timeout: ${late.username}`);
        await this.finishMatch(match, { winnerId: opp.id, reason: EndReason.Timeout });
      }).catch((err) => this.log.error?.('turn timeout failed', err));
    }, ms);
    timer.unref?.();
    this.turnTimers.set(match.id, timer);
  }

  clearTurnTimer(match) {
    const timer = this.turnTimers.get(match.id);
    if (timer) clearTimeout(timer);
    this.turnTimers.delete(match.id);
    match.turnDeadline = null;
  }

  async finishMatch(match, { winnerId, reason, winningLine = null }) {
    const [a, b] = match.players;
    const scoreA = winnerId === null ? 0.5 : winnerId === a.id ? 1 : 0;
    const [ra, rb] = Elo.update(a.rating, b.rating, scoreA, this.eloK);
    match.ratingChanges = {
      [a.id]: { before: a.rating, after: ra },
      [b.id]: { before: b.rating, after: rb },
    };

    match.finish({ winnerId, reason, winningLine });
    try {
      await this.matchRepository.finish(match.id, {
        winnerId,
        ratings: [
          { playerId: a.id, rating: ra },
          { playerId: b.id, rating: rb },
        ],
      });
      a.rating = ra;
      b.rating = rb;
    } catch (err) {
      // база не відповіла: рейтинг не чіпаємо, але гравців все одно відпускаємо
      this.log.error?.(`[match ${match.id.slice(0, 8)}] не вдалося зберегти результат:`, err.message);
      match.ratingChanges = null;
    }

    this.log.info?.(
      `[match ${match.id.slice(0, 8)}] end: ${reason}, winner=${winnerId ? match.getPlayer(winnerId).username : 'draw'}`,
    );
    this.broadcastState(match, 'match:end');
    this.release(match);
  }

  async cancelMatch(match) {
    match.cancel();
    try {
      await this.matchRepository.cancel(match.id);
    } catch (err) {
      this.log.error?.(`[match ${match.id.slice(0, 8)}] не вдалося зберегти скасування:`, err.message);
    }
    for (const p of match.players) this.send(p.id, 'match:canceled', { matchId: match.id });
    this.release(match);
  }

  release(match) {
    this.clearTurnTimer(match);
    for (const p of match.players) {
      if (this.playerMatch.get(p.id) === match.id) this.playerMatch.delete(p.id);
      this.clearDisconnectTimer(p.id);
    }
    if (match.code) this.rooms.delete(match.code);
    this.matches.delete(match.id);
  }

  async leave(playerId) {
    const match = this.getMatchOf(playerId);
    if (!match) return ServiceResult.fail(ErrorCodes.NOT_IN_MATCH, t.NOT_IN_MATCH);
    return this.withLock(match.id, async () => {
      if (match.status === MatchStatus.Waiting) {
        await this.cancelMatch(match);
      } else if (match.status === MatchStatus.Active) {
        const opp = match.opponentOf(playerId);
        await this.finishMatch(match, { winnerId: opp.id, reason: EndReason.Surrender });
      }
      return ServiceResult.ok();
    });
  }

  clearDisconnectTimer(playerId) {
    const timer = this.disconnectTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(playerId);
    }
  }

  async handleDisconnect(playerId) {
    if (this.stopping) return; // сервер зупиняється — це не гравець пішов
    const match = this.getMatchOf(playerId);
    if (!match) return;
    await this.withLock(match.id, async () => {
      if (match.status === MatchStatus.Waiting) {
        await this.cancelMatch(match);
        return;
      }
      if (match.status !== MatchStatus.Active) return;
      const me = match.getPlayer(playerId);
      me.connected = false;
      const opp = match.opponentOf(playerId);

      if (this.reconnectGraceMs <= 0) {
        await this.finishMatch(match, { winnerId: opp.id, reason: EndReason.Disconnect });
        return;
      }
      this.send(opp.id, 'opponent:disconnected', { graceMs: this.reconnectGraceMs });
      this.send(opp.id, 'match:state', match.toStateDto(opp.id));
      this.waitForReturn(match, playerId);
    });
  }

  // чекаємо, поки гравець повернеться; не повернувся — технічна поразка,
  // а якщо немає обох, то партію просто скасовуємо
  waitForReturn(match, playerId) {
    const me = match.getPlayer(playerId);
    const opp = match.opponentOf(playerId);
    this.clearDisconnectTimer(playerId);
    const timer = setTimeout(
      () => {
        this.disconnectTimers.delete(playerId);
        this.withLock(match.id, async () => {
          if (match.status !== MatchStatus.Active || me.connected) return;
          if (!opp.connected) await this.cancelMatch(match);
          else await this.finishMatch(match, { winnerId: opp.id, reason: EndReason.Disconnect });
        }).catch((err) => this.log.error?.('technical defeat failed', err));
      },
      Math.max(this.reconnectGraceMs, 1),
    );
    timer.unref?.();
    this.disconnectTimers.set(playerId, timer);
  }

  // Після перезапуску сервера піднімаємо активні партії з бази: відтворюємо всі ходи по черзі
  // і чекаємо, поки гравці перепідключаться. Партії старих режимів (поле 3x3x3) просто скасовуємо.
  async restoreActive() {
    const rows = await this.matchRepository.loadActive();
    let restored = 0;
    for (const row of rows) {
      const [x, o] = ['X', 'O'].map((s) => row.players.find((p) => p.symbol === s));
      if (row.mode !== CURRENT_MODE || !x || !o) {
        await this.matchRepository.cancel(row.id);
        continue;
      }
      const match = new Match({ id: row.id, createdAt: row.createdAt, rules: this.rules });
      match.addPlayer(x);
      match.addPlayer(o);
      match.start();
      for (const mv of row.moves) {
        match.applyMove(mv.playerId, mv.x, mv.y, mv.z);
        match.passTurn();
      }
      for (const p of match.players) {
        p.connected = false;
        this.playerMatch.set(p.id, match.id);
      }
      this.matches.set(match.id, match);
      this.startTurnTimer(match);
      for (const p of match.players) this.waitForReturn(match, p.id);
      restored += 1;
    }
    return restored;
  }

  async handleConnect(playerId) {
    const match = this.getMatchOf(playerId);
    if (!match) return;
    await this.withLock(match.id, async () => {
      if (match.status === MatchStatus.Waiting) {
        this.send(playerId, 'room:created', { code: match.code, matchId: match.id });
        return;
      }
      if (match.status !== MatchStatus.Active) return;
      const me = match.getPlayer(playerId);
      const wasOffline = !me.connected;
      me.connected = true;
      this.clearDisconnectTimer(playerId);
      if (wasOffline) {
        const opp = match.opponentOf(playerId);
        this.send(opp.id, 'opponent:reconnected', {});
        this.broadcastState(match);
      } else {
        this.send(playerId, 'match:state', match.toStateDto(playerId));
      }
    });
  }

  // активні партії не скасовуємо — вони лишаються в базі й відновляться після запуску
  async shutdown() {
    this.stopping = true;
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.disconnectTimers.clear();
    for (const timer of this.turnTimers.values()) clearTimeout(timer);
    this.turnTimers.clear();
    for (const match of [...this.matches.values()]) {
      if (match.status !== MatchStatus.Waiting) continue;
      try {
        await this.cancelMatch(match);
      } catch (err) {
        this.log.error?.(err);
      }
    }
  }
}

module.exports = { GameManager };
