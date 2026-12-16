'use strict';
/**
 * Пакет «Бізнес-логіка». Оркестратор ігрових сесій (ЛР №3, рис. 2–4, 7).
 *
 * GameManager тримає в пам'яті всі активні партії (асоціація 1..* з Match),
 * перевіряє чергу ходу, викликає GameLogic для перевірки правил і виграшу,
 * зберігає дані через репозиторії та розсилає події гравцям через notifier.
 *
 * notifier — об'єкт з методом send(playerId, type, payload); його реалізує WebSocketController.
 */
const { Match, MatchStatus, EndReason } = require('../domain/Match');
const { GameLogic } = require('./GameLogic');
const Elo = require('./Elo');
const { buildModes, DEFAULT_MODE } = require('../domain/GameModes');
const { ServiceResult, ErrorCodes } = require('../common/ServiceResult');
const t = require('../locale/uk');

class GameManager {
  /**
   * @param {{
   *   matchRepository: object, playerRepository: object, notifier: {send: Function},
   *   logic?: GameLogic, reconnectGraceMs?: number, eloK?: number, logger?: Console
   * }} deps
   */
  constructor({
    matchRepository, playerRepository, notifier, logic,
    reconnectGraceMs = 15000, eloK = 32, maxPieces = 3, moveLimit = 60, turnTimeMs = 0, modes, logger = console,
  }) {
    this.matchRepository = matchRepository;
    this.playerRepository = playerRepository;
    this.notifier = notifier;
    this.logic = logic || new GameLogic();
    this.reconnectGraceMs = reconnectGraceMs;
    this.eloK = eloK;
    /** Доступні режими гри: id → правила (див. domain/GameModes.js). */
    this.modes = modes || buildModes({ maxPieces, moveLimit, turnTimeMs });
    this.log = logger;

    /** @type {Map<string, Match>} */
    this.matches = new Map();
    /** playerId → matchId (партія, у якій зараз бере участь гравець) */
    this.playerMatch = new Map();
    /** код кімнати → matchId */
    this.rooms = new Map();
    /** playerId → таймер технічної поразки */
    this.disconnectTimers = new Map();
    /** matchId → Promise (послідовна обробка подій однієї партії) */
    this.locks = new Map();
    /** matchId → таймер ходу */
    this.turnTimers = new Map();
  }

  // ---------------------------------------------------------------- службові

  /** Виконує fn послідовно для однієї партії, щоб два одночасні ходи не зіпсували стан. */
  withLock(matchId, fn) {
    const prev = this.locks.get(matchId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => {});
    this.locks.set(matchId, tail);
    tail.then(() => { if (this.locks.get(matchId) === tail) this.locks.delete(matchId); });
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

  // ---------------------------------------------------------------- створення партій

  /** @returns {object|null} правила режиму або null, якщо такого режиму немає */
  getMode(modeId = DEFAULT_MODE) {
    return Object.prototype.hasOwnProperty.call(this.modes, modeId) ? this.modes[modeId] : null;
  }

  /** Швидка гра: обидва гравці відомі одразу, партія стартує негайно. */
  async createMatch(playerA, playerB, modeId = DEFAULT_MODE) {
    const mode = this.getMode(modeId);
    const row = await this.matchRepository.createWaiting(mode.id);
    const match = new Match({ id: row.id, createdAt: row.createdAt, rules: mode });
    for (const p of [playerA, playerB]) {
      const symbol = match.addPlayer(p);
      await this.matchRepository.addPlayer(match.id, p.id, symbol);
      this.playerMatch.set(p.id, match.id);
    }
    this.matches.set(match.id, match);
    await this.startMatch(match);
    return ServiceResult.ok(match);
  }

  /** Приватна кімната: створюється з першим гравцем і чекає на другого. */
  async createRoom(player, code, modeId = DEFAULT_MODE) {
    const mode = this.getMode(modeId);
    const row = await this.matchRepository.createWaiting(mode.id);
    const match = new Match({ id: row.id, code, createdAt: row.createdAt, rules: mode });
    const symbol = match.addPlayer(player);
    await this.matchRepository.addPlayer(match.id, player.id, symbol);
    this.matches.set(match.id, match);
    this.playerMatch.set(player.id, match.id);
    this.rooms.set(code, match.id);
    this.send(player.id, 'room:created', { code, matchId: match.id, mode: mode.id });
    return ServiceResult.ok(match);
  }

  async joinRoom(player, code) {
    const matchId = this.rooms.get(String(code || '').trim().toUpperCase());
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
    this.log.info?.(`[match ${match.id.slice(0, 8)}] start (${match.rules.mode}): ${match.players.map((p) => `${p.username}(${p.symbol})`).join(' vs ')}`);
    this.broadcastState(match, 'match:start');
  }

  // ---------------------------------------------------------------- хід (ProcessMove, ЛР №3 рис. 7)

  /**
   * @param {string} playerId
   * @param {{x:number, y:number, z:number}} move MoveDto
   * @returns {Promise<ServiceResult>}
   */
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
      const valid = this.logic.validateMove(match.board, x, y, z);
      if (!valid.success) return valid;

      // Спочатку зберігаємо хід у БД, потім змінюємо стан у пам'яті.
      // Зникнення найстарішої фігури окремо не зберігаємо: його однозначно відтворює порядок ходів.
      await this.matchRepository.saveMove(match.id, playerId, { x, y, z }, match.moves.length + 1);
      match.applyMove(playerId, x, y, z);

      // Лінію шукаємо вже після зникнення найстарішої фігури — рахуються лише фігури на полі.
      const line = GameLogic.findWinningLine(match.board, x, y, z);
      if (line) {
        await this.finishMatch(match, { winnerId: playerId, reason: EndReason.Win, winningLine: line });
      } else if (GameLogic.isDraw(match.board) || match.moveLimitReached()) {
        await this.finishMatch(match, { winnerId: null, reason: EndReason.Draw });
      } else {
        match.passTurn();
        this.startTurnTimer(match);
        this.broadcastState(match);
      }
      return ServiceResult.ok(match.toStateDto(playerId));
    });
  }

  // ---------------------------------------------------------------- таймер ходу

  /**
   * Запускає відлік для гравця, який зараз ходить. Час рахує лише сервер: клієнт показує
   * залишок, але не може його змінити. Не встиг — технічна поразка (EndReason.Timeout).
   */
  startTurnTimer(match) {
    this.clearTurnTimer(match);
    const ms = match.rules.turnTimeMs;
    if (!ms) return;
    match.turnDeadline = Date.now() + ms;
    const movesAtStart = match.moves.length;
    const timer = setTimeout(() => {
      this.turnTimers.delete(match.id);
      this.withLock(match.id, async () => {
        // Перевіряємо, що за цей час ніхто не походив і партія ще триває.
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

  // ---------------------------------------------------------------- завершення

  async finishMatch(match, { winnerId, reason, winningLine = null }) {
    const [a, b] = match.players;
    // Рейтинг змінюється лише в рейтинговому режимі; товариські партії його не чіпають.
    let ra = a.rating; let rb = b.rating;
    if (match.rules.ranked) {
      const scoreA = winnerId === null ? 0.5 : (winnerId === a.id ? 1 : 0);
      [ra, rb] = Elo.update(a.rating, b.rating, scoreA, this.eloK);
      match.ratingChanges = {
        [a.id]: { before: a.rating, after: ra },
        [b.id]: { before: b.rating, after: rb },
      };
    }

    match.finish({ winnerId, reason, winningLine });
    try {
      await this.matchRepository.finish(match.id, {
        winnerId,
        ratings: match.rules.ranked ? [{ playerId: a.id, rating: ra }, { playerId: b.id, rating: rb }] : [],
      });
      a.rating = ra;
      b.rating = rb;
    } catch (err) {
      // Результат не збережено — рейтинг не змінюємо, але гравців однаково відпускаємо з партії.
      this.log.error?.(`[match ${match.id.slice(0, 8)}] не вдалося зберегти результат:`, err.message);
      match.ratingChanges = null;
    }

    this.log.info?.(`[match ${match.id.slice(0, 8)}] end: ${reason}, winner=${winnerId ? match.getPlayer(winnerId).username : 'draw'}`);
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

  /** Гравець сам виходить з партії: в активній грі це поразка, у кімнаті очікування — скасування. */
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

  // ---------------------------------------------------------------- розрив і відновлення з'єднання (ЛР №3, рис. 3)

  clearDisconnectTimer(playerId) {
    const timer = this.disconnectTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(playerId);
    }
  }

  async handleDisconnect(playerId) {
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
      this.clearDisconnectTimer(playerId);
      const timer = setTimeout(() => {
        this.disconnectTimers.delete(playerId);
        this.withLock(match.id, async () => {
          if (match.status === MatchStatus.Active && !me.connected) {
            await this.finishMatch(match, { winnerId: opp.id, reason: EndReason.Disconnect });
          }
        }).catch((err) => this.log.error?.('technical defeat failed', err));
      }, this.reconnectGraceMs);
      timer.unref?.();
      this.disconnectTimers.set(playerId, timer);
    });
  }

  /** Викликається, коли гравець (знову) підключився: повертаємо його в партію, якщо вона триває. */
  async handleConnect(playerId) {
    const match = this.getMatchOf(playerId);
    if (!match) return;
    await this.withLock(match.id, async () => {
      if (match.status === MatchStatus.Waiting) {
        this.send(playerId, 'room:created', { code: match.code, matchId: match.id, mode: match.rules.mode });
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

  /** Під час зупинки сервера скасовуємо всі незавершені партії. */
  async shutdown() {
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.disconnectTimers.clear();
    for (const timer of this.turnTimers.values()) clearTimeout(timer);
    this.turnTimers.clear();
    for (const match of [...this.matches.values()]) {
      try { await this.cancelMatch(match); } catch (err) { this.log.error?.(err); }
    }
  }
}

module.exports = { GameManager };
