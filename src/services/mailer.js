'use strict';
// Відправка листів. Якщо задано BREVO_API_KEY — через Brevo (HTTP API), інакше лист просто
// друкується в консоль сервера: для розробки цього досить, код видно в терміналі.
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

class ConsoleMailer {
  constructor(logger = console) {
    this.log = logger;
  }

  async send({ to, subject, text }) {
    this.log.info?.(`\n[лист] Кому: ${to}\n[лист] Тема: ${subject}\n${text}\n`);
  }
}

class BrevoMailer {
  constructor({ apiKey, from, fromName, fetchImpl = globalThis.fetch, timeoutMs = 10000 }) {
    this.apiKey = apiKey;
    this.from = from;
    this.fromName = fromName;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async send({ to, subject, text, html }) {
    const res = await this.fetch(BREVO_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'api-key': this.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: this.from, name: this.fromName },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
    });
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text().catch(() => '')}`);
  }
}

function createMailer(config, { logger, fetchImpl } = {}) {
  if (config.mail.brevoApiKey) {
    if (!config.mail.from) throw new Error('Для відправки через Brevo задайте MAIL_FROM у .env');
    return new BrevoMailer({
      apiKey: config.mail.brevoApiKey,
      from: config.mail.from,
      fromName: config.mail.fromName,
      fetchImpl,
      timeoutMs: config.externalTimeoutMs,
    });
  }
  return new ConsoleMailer(logger);
}

module.exports = { createMailer, ConsoleMailer, BrevoMailer };
