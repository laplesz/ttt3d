'use strict';
// Документація API: загальна частина тут, опис кожного маршруту — у коментарях @openapi поруч із кодом.
const path = require('node:path');
const swaggerJsdoc = require('swagger-jsdoc');

const definition = {
  openapi: '3.0.3',
  info: {
    title: '3D Хрестики-нулики — API',
    version: '1.0.0',
    description: [
      'HTTP API гри. Сама гра (пошук суперника, ходи) іде через WebSocket `/ws`, його тут не описано.',
      '',
      '**Як спробувати захищені маршрути:** увійдіть через `POST /auth/login` або `POST /auth/register`',
      '(кнопка «Try it out»). Сервер поставить cookie сесії, і браузер сам додаватиме її до наступних запитів.',
    ].join('\n'),
  },
  tags: [
    { name: 'Вхід', description: 'Реєстрація, вхід, вихід' },
    { name: 'Гравець', description: 'Профіль, історія, рейтинг' },
    { name: 'Службове' },
  ],
  components: {
    securitySchemes: {
      session: { type: 'apiKey', in: 'cookie', name: 'ttt_session' },
    },
    schemas: {
      Player: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          username: { type: 'string', example: 'Олена' },
          email: { type: 'string', example: 'olena@example.com' },
          rating: { type: 'integer', example: 1000 },
          emailVerified: { type: 'boolean', example: true },
        },
      },
      Stats: {
        type: 'object',
        properties: {
          total: { type: 'integer', example: 12 },
          wins: { type: 'integer', example: 7 },
          losses: { type: 'integer', example: 4 },
          draws: { type: 'integer', example: 1 },
        },
      },
      HistoryItem: {
        type: 'object',
        properties: {
          matchId: { type: 'string', format: 'uuid' },
          endedAt: { type: 'string', format: 'date-time' },
          symbol: { type: 'string', enum: ['X', 'O'] },
          mode: {
            type: 'string',
            enum: ['cube4', 'pieces3', 'classic'],
            description: 'cube4 — поточна гра 4x4x4; решта — старі партії на полі 3x3x3',
          },
          opponent: { type: 'string', example: 'Тарас' },
          result: { type: 'string', enum: ['win', 'loss', 'draw'] },
          moves: { type: 'integer', example: 9 },
        },
      },
      Error: {
        type: 'object',
        properties: {
          error: { type: 'string', example: 'BAD_CREDENTIALS' },
          message: { type: 'string', example: 'Неправильний e-mail або пароль.' },
        },
      },
    },
    responses: {
      Unauthorized: {
        description: 'Потрібно увійти',
        content: { 'application/json': { example: { error: 'UNAUTHORIZED' } } },
      },
      TooManyRequests: {
        description: 'Забагато спроб з цього IP, повторіть пізніше',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
    },
  },
};

function buildSpec() {
  return swaggerJsdoc({
    definition,
    apis: [path.join(__dirname, '..', 'app.js'), path.join(__dirname, '..', 'controllers', 'AuthController.js')],
  });
}

module.exports = { buildSpec };
