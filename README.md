# 3D Хрестики-нулики (Web-додаток)

Онлайн-гра для двох у браузері на полі 3×3×3: Node.js + Express + WebSocket + Prisma (PostgreSQL) + Three.js, вхід через Google OAuth 2.0.

## Правила

Куб 4×4×4. Гравці по черзі ставлять ✕ і ○; перемагає той, хто першим займе **чотири клітинки на одній прямій**
(76 можливих ліній: 48 уздовж осей, 24 діагоналі в шарах, 4 через увесь куб). Якщо заповнено всі 64 клітинки,
а лінії немає — нічия. Кожна партія змінює рейтинг Ело.

На кожен хід 45 секунд (рахує сервер); хто не встиг — програє. Час задається в `TURN_TIME_MS`.

Якщо сервер перезапустити посеред гри (з PostgreSQL), активні партії відновлюються з бази, а браузери гравців
перепідключаються самі. Хто не повернувся за `RECONNECT_GRACE_MS`, програє.

### Чому 4×4×4, а не 3×3×3

Правила на полі 3×3×3 перевірено перебором (`tools/solver`): перший гравець там виграє примусово вже на 4-му ході,
і жодні обмеження (заборона центру, ліміт фігур на полі) цього не виправляють — або перший виграє одразу,
або виграти стає майже неможливо. Куб 4×4×4 (гра Qubic) значно глибший: стратегія для першого гравця
настільки складна, що для людей гра лишається чесною.

## Швидкий старт

```bash
npm install
npx prisma generate
cp .env.example .env            # Windows: copy .env.example .env  — далі відредагуйте .env
createdb -U postgres ttt3d      # або в psql: CREATE DATABASE ttt3d;
npx prisma migrate deploy
npm start                       # http://localhost:3000
```

Без PostgreSQL (дані в пам'яті, для демонстрації): у `.env` встановіть `STORAGE=memory` і `DEV_LOGIN=true`, потім `npm start`.

Щоб зіграти самому з собою, відкрийте другу вкладку в режимі інкогніто й увійдіть під іншим іменем (`DEV_LOGIN=true`).

## Вхід і реєстрація

- **E-mail і пароль.** Паролі зберігаються лише як хеш scrypt; з одного IP — не більше `AUTH_RATE_LIMIT` спроб за 10 хвилин.
- **Google.** Кнопка з'являється, коли в `.env` задано `GOOGLE_CLIENT_ID` і `GOOGLE_CLIENT_SECRET`.
  Якщо e-mail Google збігається з уже зареєстрованим (і підтверджений Google), це той самий акаунт.

Як отримати ключі Google:

1. https://console.cloud.google.com → створіть проєкт.
2. **APIs & Services → OAuth consent screen**: тип External, назва застосунку, ваш e-mail; додайте себе в Test users.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, тип **Web application**.
4. **Authorized redirect URIs**: `http://localhost:3000/auth/google/callback` (на сервері — `https://ваш-домен/auth/google/callback`).
5. Скопіюйте Client ID і Client secret у `.env` і перезапустіть сервер.

### Підтвердження пошти

Після реєстрації з паролем на пошту приходить 6-значний код (дійсний 15 хвилин, 5 спроб, новий — не частіше разу
на хвилину). Поки пошту не підтверджено, грати не можна. Вхід через Google підтверджувати не треба.

- **Розробка:** листи не відправляються, а друкуються в терміналі сервера — код видно там.
- **Справжні листи — через Brevo** (безкоштовно до 300 листів на день):
  1. Зареєструйтеся на https://www.brevo.com.
  2. **Senders, Domains & Dedicated IPs → Senders → Add a sender**: вкажіть свою пошту й підтвердьте її.
  3. **SMTP & API → API Keys → Generate a new API key**.
  4. У `.env`: `BREVO_API_KEY=...` і `MAIL_FROM=ваша-підтверджена@пошта`.

## Документація API

Swagger: http://localhost:3000/api-docs (опис у форматі OpenAPI — `/api-docs.json`).
Маршрути описано коментарями `@openapi` поруч із кодом, загальна частина — у `src/docs/openapi.js`.

## Якість коду

```bash
npm run lint          # ESLint: шукає помилки в коді
npm run format        # Prettier: форматує весь код в одному стилі
npm run format:check  # лише перевірити, чи все відформатовано
```

## Тести

```bash
npm test                                                           # 48 тестів
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/ttt3d_test npm test   # + 5 на PostgreSQL
```

Повна документація (пояснювальна записка, інструкція системного програміста, інструкція користувача) — у звіті до лабораторної роботи №5.
