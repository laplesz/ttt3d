'use strict';
// Робота з PostgreSQL через Prisma.
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

function createPrismaClient(databaseUrl) {
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return new PrismaClient({ adapter });
}

function toPlayer(row) {
  return (
    row && {
      id: row.id,
      googleId: row.googleId,
      username: row.username,
      email: row.email,
      rating: row.rating,
      createdAt: row.createdAt,
      emailVerified: Boolean(row.emailVerifiedAt),
    }
  );
}

class PrismaPlayerRepository {
  constructor(prisma) {
    this.prisma = prisma;
  }

  async upsertByGoogleId({ googleId, username, email }) {
    const row = await this.prisma.player.upsert({
      where: { googleId },
      update: { username, email },
      create: { googleId, username, email, emailVerifiedAt: new Date() },
    });
    return toPlayer(row);
  }

  async findById(id) {
    return toPlayer(await this.prisma.player.findUnique({ where: { id } }));
  }

  async findByGoogleId(googleId) {
    return toPlayer(await this.prisma.player.findUnique({ where: { googleId } }));
  }

  // єдиний метод, що повертає хеш пароля — він потрібен лише для перевірки при вході
  async findByEmail(email) {
    const row = await this.prisma.player.findUnique({ where: { email } });
    return row && { ...toPlayer(row), passwordHash: row.passwordHash };
  }

  // null, якщо такий e-mail уже є (могли зареєструватися одночасно)
  async create({ username, email, passwordHash = null, googleId = null, emailVerified = false }) {
    const emailVerifiedAt = emailVerified ? new Date() : null;
    try {
      return toPlayer(
        await this.prisma.player.create({ data: { username, email, passwordHash, googleId, emailVerifiedAt } }),
      );
    } catch (err) {
      if (err.code === 'P2002') return null;
      throw err;
    }
  }

  // Google підтвердив пошту — отже, вона підтверджена й у нас
  async linkGoogle(id, googleId) {
    const data = { googleId, emailVerifiedAt: new Date(), verifyCodeHash: null, verifyExpiresAt: null };
    return toPlayer(await this.prisma.player.update({ where: { id }, data }));
  }

  async getVerification(id) {
    return this.prisma.player.findUnique({
      where: { id },
      select: {
        emailVerifiedAt: true,
        verifyCodeHash: true,
        verifyExpiresAt: true,
        verifySentAt: true,
        verifyAttempts: true,
      },
    });
  }

  async setVerifyCode(id, { codeHash, expiresAt }) {
    await this.prisma.player.update({
      where: { id },
      data: { verifyCodeHash: codeHash, verifyExpiresAt: expiresAt, verifySentAt: new Date(), verifyAttempts: 0 },
    });
  }

  async addVerifyAttempt(id) {
    await this.prisma.player.update({ where: { id }, data: { verifyAttempts: { increment: 1 } } });
  }

  async markVerified(id) {
    await this.prisma.player.update({
      where: { id },
      data: { emailVerifiedAt: new Date(), verifyCodeHash: null, verifyExpiresAt: null, verifyAttempts: 0 },
    });
  }

  async leaderboard(limit = 10) {
    const rows = await this.prisma.player.findMany({
      orderBy: [{ rating: 'desc' }, { createdAt: 'asc' }],
      take: limit,
    });
    return rows.map(toPlayer);
  }

  async stats(playerId) {
    const finished = { status: 'Finished', players: { some: { playerId } } };
    const [total, wins, draws] = await Promise.all([
      this.prisma.match.count({ where: finished }),
      this.prisma.match.count({ where: { ...finished, winnerId: playerId } }),
      this.prisma.match.count({ where: { ...finished, winnerId: null } }),
    ]);
    return { total, wins, draws, losses: total - wins - draws };
  }
}

class PrismaMatchRepository {
  constructor(prisma) {
    this.prisma = prisma;
  }

  async createWaiting(mode = 'pieces3') {
    const row = await this.prisma.match.create({ data: { status: 'Waiting', mode } });
    return { id: row.id, createdAt: row.createdAt };
  }

  async addPlayer(matchId, playerId, symbol) {
    await this.prisma.matchPlayer.create({ data: { matchId, playerId, symbol } });
  }

  async activate(matchId) {
    await this.prisma.match.update({ where: { id: matchId }, data: { status: 'Active' } });
  }

  async saveMove(matchId, playerId, { x, y, z }, seq) {
    await this.prisma.move.create({ data: { matchId, playerId, seq, x, y, z } });
  }

  // результат і рейтинги — однією транзакцією
  async finish(matchId, { winnerId, ratings }) {
    await this.prisma.$transaction([
      this.prisma.match.update({
        where: { id: matchId },
        data: { status: 'Finished', winnerId, endedAt: new Date() },
      }),
      ...ratings.map(({ playerId, rating }) =>
        this.prisma.player.update({ where: { id: playerId }, data: { rating } }),
      ),
    ]);
  }

  async cancel(matchId) {
    await this.prisma.match.update({
      where: { id: matchId },
      data: { status: 'Canceled', endedAt: new Date() },
    });
  }

  // кімнати очікування після перезапуску не відновити: код кімнати є лише в пам'яті
  async cancelWaiting() {
    const r = await this.prisma.match.updateMany({
      where: { status: 'Waiting' },
      data: { status: 'Canceled', endedAt: new Date() },
    });
    return r.count;
  }

  async loadActive() {
    const rows = await this.prisma.match.findMany({
      where: { status: 'Active' },
      include: { players: { include: { player: true } }, moves: { orderBy: { seq: 'asc' } } },
    });
    return rows.map((m) => ({
      id: m.id,
      mode: m.mode,
      createdAt: m.createdAt,
      players: m.players.map((p) => ({
        id: p.playerId,
        username: p.player.username,
        rating: p.player.rating,
        symbol: p.symbol,
      })),
      moves: m.moves.map(({ playerId, x, y, z }) => ({ playerId, x, y, z })),
    }));
  }

  async history(playerId, limit = 20) {
    const rows = await this.prisma.match.findMany({
      where: { status: 'Finished', players: { some: { playerId } } },
      orderBy: { endedAt: 'desc' },
      take: limit,
      include: { players: { include: { player: true } }, _count: { select: { moves: true } } },
    });
    return rows.map((m) => {
      const me = m.players.find((p) => p.playerId === playerId);
      const opp = m.players.find((p) => p.playerId !== playerId);
      return {
        matchId: m.id,
        endedAt: m.endedAt,
        symbol: me ? me.symbol : null,
        mode: m.mode,
        opponent: opp ? opp.player.username : '—',
        result: m.winnerId === null ? 'draw' : m.winnerId === playerId ? 'win' : 'loss',
        moves: m._count.moves,
      };
    });
  }

  async getMoves(matchId) {
    return this.prisma.move.findMany({ where: { matchId }, orderBy: { seq: 'asc' } });
  }
}

module.exports = { createPrismaClient, PrismaPlayerRepository, PrismaMatchRepository };
