'use strict';
// Пошук суперника (черга) і кімнати за кодом.
const { randomInt } = require('node:crypto');
const { ServiceResult, ErrorCodes } = require('../common/ServiceResult');
const t = require('../locale/uk');

// без 0/O і 1/I/L, щоб код не плутали
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

class MatchmakingService {
  constructor(gameManager) {
    this.gm = gameManager;
    this.queue = [];
  }

  isQueued(playerId) {
    return this.queue.some((p) => p.id === playerId);
  }

  isBusy(playerId) {
    return this.isQueued(playerId) || this.gm.isBusy(playerId);
  }

  async joinQueue(player) {
    if (this.isBusy(player.id)) return ServiceResult.fail(ErrorCodes.ALREADY_IN_MATCH, t.ALREADY_IN_MATCH);
    const opponent = this.queue.shift();
    if (!opponent) {
      this.queue.push(player);
      this.gm.send(player.id, 'queue:waiting', { position: this.queue.length });
      return ServiceResult.ok({ waiting: true });
    }
    // хто чекав довше, той ходить першим
    return this.gm.createMatch(opponent, player);
  }

  leaveQueue(playerId) {
    const before = this.queue.length;
    this.queue = this.queue.filter((p) => p.id !== playerId);
    if (this.queue.length !== before) this.gm.send(playerId, 'queue:left', {});
    return ServiceResult.ok();
  }

  generateCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.gm.rooms.has(code)) return code;
    }
  }

  async createRoom(player) {
    if (this.isBusy(player.id)) return ServiceResult.fail(ErrorCodes.ALREADY_IN_MATCH, t.ALREADY_IN_MATCH);
    return this.gm.createRoom(player, this.generateCode());
  }

  async joinRoom(player, code) {
    if (this.isBusy(player.id)) {
      const own = this.gm.getMatchOf(player.id);
      const wanted = String(code || '')
        .trim()
        .toUpperCase();
      if (own && own.code && own.code === wanted) return ServiceResult.fail(ErrorCodes.OWN_ROOM, t.OWN_ROOM);
      return ServiceResult.fail(ErrorCodes.ALREADY_IN_MATCH, t.ALREADY_IN_MATCH);
    }
    return this.gm.joinRoom(player, code);
  }

  async handleDisconnect(playerId) {
    this.queue = this.queue.filter((p) => p.id !== playerId);
    await this.gm.handleDisconnect(playerId);
  }
}

module.exports = { MatchmakingService, CODE_ALPHABET, CODE_LENGTH };
