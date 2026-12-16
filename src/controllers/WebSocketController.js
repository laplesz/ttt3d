'use strict';
/**
 * Пакет «Об'єкти управління». Обмін подіями з клієнтами в реальному часі (WebSocket, шлях /ws).
 *
 * Кожне повідомлення — JSON виду {"type": "...", ...дані}.
 * Клієнт → сервер:  queue:join {mode}, queue:leave, room:create {mode}, room:join {code}, move {x,y,z}, match:leave, state:get
 * Сервер → клієнт:  hello, queue:waiting, queue:left, room:created, match:start, match:state, match:end,
 *                   match:canceled, move:rejected, opponent:disconnected, opponent:reconnected,
 *                   session:replaced, error
 */
const { WebSocketServer } = require('ws');
const { COOKIE_NAME, parseCookies } = require('./session');
const { ErrorCodes } = require('../common/ServiceResult');
const t = require('../locale/uk');

const MAX_MESSAGES_PER_SECOND = 20;
const HEARTBEAT_MS = 30000;

class WebSocketController {
  /**
   * @param {{authController: object, playerRepository: object, logger?: Console}} deps
   */
  constructor({ authController, playerRepository, logger = console }) {
    this.auth = authController;
    this.players = playerRepository;
    this.log = logger;
    /** playerId → WebSocket (одне активне з'єднання на гравця) */
    this.sockets = new Map();
    this.gameManager = null;
    this.matchmaking = null;
  }

  /** GameManager і MatchmakingService створюються після контролера (контролер — їхній notifier). */
  bind({ gameManager, matchmaking }) {
    this.gameManager = gameManager;
    this.matchmaking = matchmaking;
  }

  /** Реалізація notifier для GameManager. */
  send(playerId, type, payload = {}) {
    const ws = this.sockets.get(playerId);
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type, ...payload }));
  }

  attach(httpServer) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });

    httpServer.on('upgrade', async (req, socket, head) => {
      try {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname !== '/ws') return socket.destroy();
        const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
        const player = await this.auth.playerFromToken(token);
        if (!player) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          return socket.destroy();
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, player));
      } catch (err) {
        this.log.error?.('upgrade failed', err);
        socket.destroy();
      }
      return undefined;
    });

    this.heartbeat = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (ws.isAlive === false) { ws.terminate(); continue; }
        ws.isAlive = false;
        ws.ping();
      }
    }, HEARTBEAT_MS);
    this.heartbeat.unref?.();
  }

  onConnection(ws, player) {
    const playerId = player.id;
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    // Друга вкладка того ж гравця витісняє першу.
    const previous = this.sockets.get(playerId);
    if (previous && previous !== ws) {
      previous.replaced = true;
      if (previous.readyState === previous.OPEN) {
        previous.send(JSON.stringify({ type: 'session:replaced' }));
        previous.close(4000, 'replaced');
      }
    }
    this.sockets.set(playerId, ws);

    const rate = { windowStart: Date.now(), count: 0 };

    ws.on('message', (raw) => {
      const now = Date.now();
      if (now - rate.windowStart > 1000) { rate.windowStart = now; rate.count = 0; }
      if (++rate.count > MAX_MESSAGES_PER_SECOND) return;
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { msg = null; }
      if (!msg || typeof msg.type !== 'string') {
        this.sendError(playerId, ErrorCodes.BAD_REQUEST, t.BAD_REQUEST);
        return;
      }
      this.dispatch(playerId, msg).catch((err) => {
        this.log.error?.(`handler ${msg.type} failed:`, err);
        this.sendError(playerId, ErrorCodes.INTERNAL, t.INTERNAL, msg.type);
      });
    });

    ws.on('close', () => {
      if (ws.replaced || this.sockets.get(playerId) !== ws) return;
      this.sockets.delete(playerId);
      this.matchmaking.handleDisconnect(playerId).catch((err) => this.log.error?.('disconnect failed', err));
    });

    ws.on('error', (err) => this.log.warn?.('ws error', err.message));

    this.send(playerId, 'hello', { player: { id: player.id, username: player.username, rating: player.rating } });
    this.gameManager.handleConnect(playerId).catch((err) => this.log.error?.('connect failed', err));
  }

  sendError(playerId, code, message, requestType) {
    this.send(playerId, 'error', { code, message, requestType });
  }

  /** Маршрутизація подій клієнта до сервісів бізнес-логіки. */
  async dispatch(playerId, msg) {
    // Свіжі дані гравця (рейтинг міг змінитися після попередньої партії).
    const player = await this.players.findById(playerId);
    if (!player) {
      this.sendError(playerId, ErrorCodes.UNAUTHORIZED, t.UNAUTHORIZED, msg.type);
      return;
    }

    let result;
    switch (msg.type) {
      case 'queue:join': result = await this.matchmaking.joinQueue(player, msg.mode); break;
      case 'queue:leave': result = this.matchmaking.leaveQueue(playerId); break;
      case 'room:create': result = await this.matchmaking.createRoom(player, msg.mode); break;
      case 'room:join': result = await this.matchmaking.joinRoom(player, msg.code); break;
      case 'match:leave': result = await this.gameManager.leave(playerId); break;
      case 'state:get': {
        const match = this.gameManager.getMatchOf(playerId);
        this.send(playerId, 'match:state', match ? match.toStateDto(playerId) : { status: null });
        return;
      }
      case 'move': {
        const move = { x: msg.x, y: msg.y, z: msg.z }; // MoveDto
        result = await this.gameManager.processMove(playerId, move);
        if (!result.success) {
          this.send(playerId, 'move:rejected', { code: result.code, message: result.message, move });
        }
        return;
      }
      default:
        this.sendError(playerId, ErrorCodes.BAD_REQUEST, t.BAD_REQUEST, msg.type);
        return;
    }
    if (result && !result.success) this.sendError(playerId, result.code, result.message, msg.type);
  }

  close() {
    clearInterval(this.heartbeat);
    for (const ws of this.wss?.clients || []) ws.terminate();
    this.wss?.close();
  }
}

module.exports = { WebSocketController };
