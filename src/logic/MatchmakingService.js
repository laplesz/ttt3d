'use strict';
/**
 * Пакет «Бізнес-логіка». Пошук суперника (матчмейкінг) і приватні кімнати.
 *  - Швидка гра: гравці стають у чергу свого режиму; щойно в черзі двоє — створюється партія.
 *    Для кожного режиму черга окрема, тож суперники завжди грають за однаковими правилами.
 *  - Кімната за кодом: гравець обирає режим, отримує 6-символьний код і передає його другу.
 */
const { randomInt } = require('node:crypto');
const { ServiceResult, ErrorCodes } = require('../common/ServiceResult');
const { DEFAULT_MODE } = require('../domain/GameModes');
const t = require('../locale/uk');

// Без схожих символів (0/O, 1/I/L), щоб код було легко продиктувати.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

class MatchmakingService {
  /** @param {import('./GameManager').GameManager} gameManager */
  constructor(gameManager) {
    this.gm = gameManager;
    /** @type {Map<string, object[]>} режим → черга гравців для швидкої гри */
    this.queues = new Map(Object.keys(gameManager.modes).map((id) => [id, []]));
  }

  isQueued(playerId) {
    for (const q of this.queues.values()) if (q.some((p) => p.id === playerId)) return true;
    return false;
  }

  removeFromQueues(playerId) {
    let removed = false;
    for (const [id, q] of this.queues) {
      const rest = q.filter((p) => p.id !== playerId);
      if (rest.length !== q.length) { this.queues.set(id, rest); removed = true; }
    }
    return removed;
  }

  checkMode(modeId) {
    return this.gm.getMode(modeId) ? null : ServiceResult.fail(ErrorCodes.UNKNOWN_MODE, t.UNKNOWN_MODE);
  }

  isBusy(playerId) {
    return this.isQueued(playerId) || this.gm.isBusy(playerId);
  }

  async joinQueue(player, modeId = DEFAULT_MODE) {
    const bad = this.checkMode(modeId);
    if (bad) return bad;
    if (this.isBusy(player.id)) return ServiceResult.fail(ErrorCodes.ALREADY_IN_MATCH, t.ALREADY_IN_MATCH);
    const queue = this.queues.get(modeId);
    const opponent = queue.shift();
    if (!opponent) {
      queue.push(player);
      this.gm.send(player.id, 'queue:waiting', { position: queue.length, mode: modeId });
      return ServiceResult.ok({ waiting: true });
    }
    // Хто чекав довше — грає хрестиками і ходить першим.
    return this.gm.createMatch(opponent, player, modeId);
  }

  leaveQueue(playerId) {
    if (this.removeFromQueues(playerId)) this.gm.send(playerId, 'queue:left', {});
    return ServiceResult.ok();
  }

  generateCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.gm.rooms.has(code)) return code;
    }
  }

  async createRoom(player, modeId = DEFAULT_MODE) {
    const bad = this.checkMode(modeId);
    if (bad) return bad;
    if (this.isBusy(player.id)) return ServiceResult.fail(ErrorCodes.ALREADY_IN_MATCH, t.ALREADY_IN_MATCH);
    return this.gm.createRoom(player, this.generateCode(), modeId);
  }

  async joinRoom(player, code) {
    if (this.isBusy(player.id)) {
      const own = this.gm.getMatchOf(player.id);
      if (own && own.code && own.code === String(code || '').trim().toUpperCase()) {
        return ServiceResult.fail(ErrorCodes.OWN_ROOM, t.OWN_ROOM);
      }
      return ServiceResult.fail(ErrorCodes.ALREADY_IN_MATCH, t.ALREADY_IN_MATCH);
    }
    return this.gm.joinRoom(player, code);
  }

  /** Розрив з'єднання: прибираємо з черги, решту робить GameManager. */
  async handleDisconnect(playerId) {
    this.removeFromQueues(playerId);
    await this.gm.handleDisconnect(playerId);
  }
}

module.exports = { MatchmakingService, CODE_ALPHABET, CODE_LENGTH };
