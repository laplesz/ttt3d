'use strict';
// Збирає застосунок. Окремо від server.js, щоб тести могли запускати сервер самі.
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');

const { AuthController } = require('./controllers/AuthController');
const { WebSocketController } = require('./controllers/WebSocketController');
const { GameManager } = require('./logic/GameManager');
const { GameLogic } = require('./logic/GameLogic');
const { MatchmakingService } = require('./logic/MatchmakingService');
const { buildModes, DEFAULT_MODE } = require('./domain/GameModes');

function createRepositories(config) {
  if (config.storage === 'postgres') {
    const {
      createPrismaClient,
      PrismaPlayerRepository,
      PrismaMatchRepository,
    } = require('./repositories/prisma/PrismaRepositories');
    if (!config.databaseUrl) throw new Error('STORAGE=postgres потребує змінної DATABASE_URL');
    const prisma = createPrismaClient(config.databaseUrl);
    return {
      playerRepository: new PrismaPlayerRepository(prisma),
      matchRepository: new PrismaMatchRepository(prisma),
      close: () => prisma.$disconnect(),
    };
  }
  const {
    MemoryStore,
    MemoryPlayerRepository,
    MemoryMatchRepository,
  } = require('./repositories/memory/MemoryRepositories');
  const store = new MemoryStore();
  return {
    playerRepository: new MemoryPlayerRepository(store),
    matchRepository: new MemoryMatchRepository(store),
    close: async () => {},
  };
}

function createApp(config, options = {}) {
  const logger = options.logger || console;
  const repos = options.repositories || createRepositories(config);
  const { playerRepository, matchRepository } = repos;

  const modes = buildModes({ maxPieces: config.maxPieces, moveLimit: config.moveLimit, turnTimeMs: config.turnTimeMs });
  const authController = new AuthController({ config, playerRepository, fetchImpl: options.fetchImpl, logger });
  const wsController = new WebSocketController({ authController, playerRepository, logger });
  const gameManager = new GameManager({
    matchRepository,
    playerRepository,
    notifier: wsController,
    logic: new GameLogic({ forbidCenterFirstMove: config.forbidCenterFirstMove }),
    reconnectGraceMs: config.reconnectGraceMs,
    eloK: config.eloK,
    modes,
    logger,
  });
  const matchmaking = new MatchmakingService(gameManager);
  wsController.bind({ gameManager, matchmaking });

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);
  app.use(cookieParser());

  app.get('/healthz', (req, res) => res.json({ status: 'ok', storage: config.storage, uptime: process.uptime() }));

  app.get('/api/config', (req, res) =>
    res.json({
      googleEnabled: authController.googleEnabled,
      passwordAuth: true,
      devLogin: config.devLogin,
      forbidCenterFirstMove: config.forbidCenterFirstMove,
      modes: Object.values(modes),
      defaultMode: DEFAULT_MODE,
      reconnectGraceMs: config.reconnectGraceMs,
    }),
  );

  app.use('/auth', authController.router());

  const requireAuth = authController.requireAuth();
  app.get('/api/me', requireAuth, async (req, res, next) => {
    try {
      const stats = await playerRepository.stats(req.player.id);
      const { id, username, email, rating, createdAt } = req.player;
      res.json({ player: { id, username, email, rating, createdAt }, stats });
    } catch (err) {
      next(err);
    }
  });
  app.get('/api/me/history', requireAuth, async (req, res, next) => {
    try {
      res.json({ history: await matchRepository.history(req.player.id, 20) });
    } catch (err) {
      next(err);
    }
  });
  app.get('/api/leaderboard', requireAuth, async (req, res, next) => {
    try {
      const top = await playerRepository.leaderboard(10);
      res.json({ leaderboard: top.map(({ id, username, rating }) => ({ id, username, rating })) });
    } catch (err) {
      next(err);
    }
  });

  // three.js віддаємо з node_modules, без CDN
  app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three')));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use((err, req, res, _next) => {
    logger.error?.('HTTP error:', err);
    res.status(500).json({ error: 'INTERNAL' });
  });

  const server = http.createServer(app);
  wsController.attach(server);

  async function close() {
    await gameManager.shutdown();
    wsController.close();
    await new Promise((resolve) => server.close(() => resolve()));
    await repos.close();
  }

  async function restore() {
    const canceled = await matchRepository.cancelWaiting();
    const restored = await gameManager.restoreActive();
    return { canceled, restored };
  }

  return { app, server, gameManager, matchmaking, wsController, repos, close, restore };
}

module.exports = { createApp, createRepositories };
