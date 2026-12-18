'use strict';
// Те саме, що й Prisma-репозиторії, але в пам'яті. Для тестів і STORAGE=memory.
const { randomUUID } = require('node:crypto');

class MemoryStore {
  constructor() {
    this.players = new Map();
    this.matches = new Map();
    this.matchPlayers = [];
    this.moves = [];
  }
}

// гравець без хешу пароля
function pub(p) {
  if (!p) return null;
  const {
    passwordHash: _h,
    emailVerifiedAt,
    verifyCodeHash: _c,
    verifyExpiresAt: _e,
    verifySentAt: _s,
    verifyAttempts: _a,
    ...rest
  } = p;
  return { ...rest, emailVerified: Boolean(emailVerifiedAt) };
}

class MemoryPlayerRepository {
  constructor(store) {
    this.s = store;
  }

  async upsertByGoogleId({ googleId, username, email }) {
    for (const p of this.s.players.values()) {
      if (p.googleId === googleId) {
        Object.assign(p, { username, email });
        return pub(p);
      }
    }
    return this.create({ googleId, username, email, emailVerified: true });
  }

  async findById(id) {
    return pub(this.s.players.get(id));
  }

  async findByGoogleId(googleId) {
    return pub([...this.s.players.values()].find((p) => p.googleId === googleId));
  }

  async findByEmail(email) {
    const p = [...this.s.players.values()].find((x) => x.email === email);
    return p ? { ...p } : null;
  }

  async create({ username, email, passwordHash = null, googleId = null, emailVerified = false }) {
    if ([...this.s.players.values()].some((p) => p.email === email)) return null;
    const p = {
      id: randomUUID(),
      googleId,
      username,
      email,
      passwordHash,
      rating: 1000,
      createdAt: new Date(),
      emailVerifiedAt: emailVerified ? new Date() : null,
      verifyCodeHash: null,
      verifyExpiresAt: null,
      verifySentAt: null,
      verifyAttempts: 0,
    };
    this.s.players.set(p.id, p);
    return pub(p);
  }

  async linkGoogle(id, googleId) {
    Object.assign(this.s.players.get(id), { googleId, emailVerifiedAt: new Date(), verifyCodeHash: null });
    return pub(this.s.players.get(id));
  }

  async getVerification(id) {
    const p = this.s.players.get(id);
    if (!p) return null;
    const { emailVerifiedAt, verifyCodeHash, verifyExpiresAt, verifySentAt, verifyAttempts } = p;
    return { emailVerifiedAt, verifyCodeHash, verifyExpiresAt, verifySentAt, verifyAttempts };
  }

  async setVerifyCode(id, { codeHash, expiresAt }) {
    Object.assign(this.s.players.get(id), {
      verifyCodeHash: codeHash,
      verifyExpiresAt: expiresAt,
      verifySentAt: new Date(),
      verifyAttempts: 0,
    });
  }

  async addVerifyAttempt(id) {
    this.s.players.get(id).verifyAttempts += 1;
  }

  async markVerified(id) {
    Object.assign(this.s.players.get(id), { emailVerifiedAt: new Date(), verifyCodeHash: null, verifyAttempts: 0 });
  }

  async leaderboard(limit = 10) {
    return [...this.s.players.values()]
      .sort((a, b) => b.rating - a.rating || a.createdAt - b.createdAt)
      .slice(0, limit)
      .map(pub);
  }

  async stats(playerId) {
    const mine = new Set(this.s.matchPlayers.filter((mp) => mp.playerId === playerId).map((mp) => mp.matchId));
    let total = 0;
    let wins = 0;
    let draws = 0;
    for (const m of this.s.matches.values()) {
      if (!mine.has(m.id) || m.status !== 'Finished') continue;
      total += 1;
      if (m.winnerId === playerId) wins += 1;
      else if (m.winnerId === null) draws += 1;
    }
    return { total, wins, draws, losses: total - wins - draws };
  }
}

class MemoryMatchRepository {
  constructor(store) {
    this.s = store;
  }

  async createWaiting(mode = 'pieces3') {
    const m = { id: randomUUID(), status: 'Waiting', mode, winnerId: null, createdAt: new Date(), endedAt: null };
    this.s.matches.set(m.id, m);
    return { id: m.id, createdAt: m.createdAt };
  }

  async addPlayer(matchId, playerId, symbol) {
    if (
      this.s.matchPlayers.some((mp) => mp.matchId === matchId && (mp.playerId === playerId || mp.symbol === symbol))
    ) {
      throw new Error('unique constraint failed on MatchPlayers');
    }
    this.s.matchPlayers.push({ matchId, playerId, symbol });
  }

  async activate(matchId) {
    this.s.matches.get(matchId).status = 'Active';
  }

  async saveMove(matchId, playerId, { x, y, z }, seq) {
    if (this.s.moves.some((mv) => mv.matchId === matchId && mv.seq === seq)) {
      throw new Error('unique constraint failed on Moves (matchId, seq)');
    }
    this.s.moves.push({ id: randomUUID(), matchId, playerId, seq, x, y, z, createdAt: new Date() });
  }

  async finish(matchId, { winnerId, ratings }) {
    const m = this.s.matches.get(matchId);
    Object.assign(m, { status: 'Finished', winnerId, endedAt: new Date() });
    for (const { playerId, rating } of ratings) this.s.players.get(playerId).rating = rating;
  }

  async cancel(matchId) {
    Object.assign(this.s.matches.get(matchId), { status: 'Canceled', endedAt: new Date() });
  }

  async cancelWaiting() {
    let n = 0;
    for (const m of this.s.matches.values()) {
      if (m.status === 'Waiting') {
        Object.assign(m, { status: 'Canceled', endedAt: new Date() });
        n += 1;
      }
    }
    return n;
  }

  async loadActive() {
    return [...this.s.matches.values()]
      .filter((m) => m.status === 'Active')
      .map((m) => ({
        id: m.id,
        mode: m.mode,
        createdAt: m.createdAt,
        players: this.s.matchPlayers
          .filter((mp) => mp.matchId === m.id)
          .map((mp) => {
            const p = this.s.players.get(mp.playerId);
            return { id: p.id, username: p.username, rating: p.rating, symbol: mp.symbol };
          }),
        moves: this.s.moves
          .filter((mv) => mv.matchId === m.id)
          .sort((a, b) => a.seq - b.seq)
          .map(({ playerId, x, y, z }) => ({ playerId, x, y, z })),
      }));
  }

  async history(playerId, limit = 20) {
    const mine = this.s.matchPlayers.filter((mp) => mp.playerId === playerId);
    return mine
      .map((mp) => this.s.matches.get(mp.matchId))
      .filter((m) => m.status === 'Finished')
      .sort((a, b) => b.endedAt - a.endedAt)
      .slice(0, limit)
      .map((m) => {
        const me = mine.find((mp) => mp.matchId === m.id);
        const opp = this.s.matchPlayers.find((mp) => mp.matchId === m.id && mp.playerId !== playerId);
        return {
          matchId: m.id,
          endedAt: m.endedAt,
          symbol: me.symbol,
          mode: m.mode,
          opponent: opp ? this.s.players.get(opp.playerId).username : '—',
          result: m.winnerId === null ? 'draw' : m.winnerId === playerId ? 'win' : 'loss',
          moves: this.s.moves.filter((mv) => mv.matchId === m.id).length,
        };
      });
  }

  async getMoves(matchId) {
    return this.s.moves.filter((mv) => mv.matchId === matchId).sort((a, b) => a.seq - b.seq);
  }
}

module.exports = { MemoryStore, MemoryPlayerRepository, MemoryMatchRepository };
