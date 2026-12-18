'use strict';
// Пошук суперника (своя черга на кожен режим) і кімнати за кодом.
const { randomInt } = require('node:crypto');
const { ServiceResult, ErrorCodes } = require('../common/ServiceResult');
const { DEFAULT_MODE } = require('../domain/GameModes');
const t = require('../locale/uk');

// без 0/O і 1/I/L, щоб код не плутали
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

class MatchmakingService {
  constructor(gameManager) {
    this.gm = gameManager;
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
      if (rest.length !== q.length) {
        this.queues.set(id, rest);
        removed = true;
      }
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
    // хто чекав довше, той ходить першим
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
      if (
        own &&
        own.code &&
        own.code ===
          String(code || '')
            .trim()
            .toUpperCase()
      ) {
        return ServiceResult.fail(ErrorCodes.OWN_ROOM, t.OWN_ROOM);
      }
      return ServiceResult.fail(ErrorCodes.ALREADY_IN_MATCH, t.ALREADY_IN_MATCH);
    }
    return this.gm.joinRoom(player, code);
  }

  async handleDisconnect(playerId) {
    this.removeFromQueues(playerId);
    await this.gm.handleDisconnect(playerId);
  }
}

module.exports = { MatchmakingService, CODE_ALPHABET, CODE_LENGTH };
