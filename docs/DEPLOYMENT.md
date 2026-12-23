# Деплой njs-server на VPS

> Пошаговая инструкция развёртывания пилотного варианта на чистом VPS (Ubuntu 22.04/24.04 LTS).
> Стек: NestJS (app) + PostgreSQL 16.15 + Valkey 8 + Keycloak 26.8, всё в Docker Compose.

---

## 0. Требования к серверу

| Ресурс | Минимум | Рекомендуемо |
|---|---|---|
| vCPU | 2 | 2–4 |
| RAM | 4 GB (+2 GB swap) | 6–8 GB |
| Диск | 25 GB SSD | 40 GB SSD |
| ОС | Ubuntu 22.04/24.04 LTS | — |

Главный потребитель памяти — **Keycloak** (JVM). На 4 GB обязательно ограничивай heap (см. §6) и собирай образ в CI, а не на VPS.

Понадобится:
- доменное имя (например `api.example.com`, `auth.example.com`), A-записи указывают на IP VPS;
- доступ по SSH с правами sudo.

---

## 1. Подготовка сервера

```bash
# Обновить систему
sudo apt update && sudo apt upgrade -y

# Установить Docker + Compose plugin (официальный скрипт)
curl -fsSL https://get.docker.com | sudo sh

# Запускать docker без sudo
sudo usermod -aG docker $USER
newgrp docker   # или перелогиниться

# Проверка
docker --version
docker compose version
```

### Swap (обязательно на 4 GB)

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

> Порты Postgres (5432), Redis (6379), app (3001), Keycloak (8080) **наружу не открываем** — доступ только через reverse-proxy и внутреннюю docker-сеть. Прод-конфиг (`docker-compose.prod.yml`) уже убирает публикацию этих портов.

---

## 2. Получить код и образ

Есть два пути. Для пилота рекомендуется **вариант A** — образ собирается в GitHub Actions (`.github/workflows/main.yml`) и пушится в GHCR, на сервере только `pull`. Это снимает нагрузку сборки с VPS.

### Вариант A — готовый образ из GHCR (рекомендуется)

```bash
# Достаточно файлов compose + .env, но проще склонировать весь репозиторий
git clone https://github.com/ivatutin/njs-server.git
cd njs-server
```

Образ публичный? Тогда `docker pull` работает сразу. Если приватный — логин в GHCR:

```bash
# PAT с правом read:packages
echo <GITHUB_PAT> | docker login ghcr.io -u <github-username> --password-stdin
```

В `docker-compose.prod.yml` раскомментируй строку с образом в сервисе `app`:

```yaml
  app:
    image: ghcr.io/ivatutin/njs-server:latest
    build: !reset null
```

### Вариант B — сборка на сервере

```bash
git clone https://github.com/ivatutin/njs-server.git
cd njs-server
# образ соберётся из docker/Dockerfile при up (см. §5)
```
Требует ~1 GB свободной RAM на время сборки — на 4 GB машине делай только при наличии swap.

---

## 3. Настроить переменные окружения

```bash
cp .env.example .env
nano .env
```

Обязательно поменяй для прода:

```dotenv
NODE_ENV=production
LOG_LEVEL=info

# --- сильные секреты (сгенерируй: openssl rand -base64 24) ---
POSTGRES_USER=appuser
POSTGRES_PASSWORD=<СГЕНЕРИРОВАННЫЙ>
POSTGRES_DB=app
REDIS_PASSWORD=<СГЕНЕРИРОВАННЫЙ>

KEYCLOAK_ADMIN=admin
KEYCLOAK_ADMIN_PASSWORD=<СГЕНЕРИРОВАННЫЙ>

# --- Keycloak для приложения (заполнишь client secret после §7) ---
KEYCLOAK_URL=http://keycloak:8080
KEYCLOAK_REALM=app
KEYCLOAK_CLIENT_ID=app-backend
KEYCLOAK_CLIENT_SECRET=<заполнить после настройки realm>

# --- публичный адрес Keycloak (им подписываются токены и ссылки в письмах) ---
KC_HOSTNAME=auth.example.com

# --- опционально: ожидаемый issuer токенов ---
# По умолчанию выводится в docker-compose.prod.yml как https://${KC_HOSTNAME}/realms/${KEYCLOAK_REALM}.
# Задавайте явно, если схема/порт публичного адреса отличаются (см. ADR-0013).
# KEYCLOAK_ISSUER=https://auth.example.com/realms/app

# --- опционально: базовый образ Keycloak для сборки (если CDN quay.io недоступен) ---
# KEYCLOAK_IMAGE=docker.io/keycloak/keycloak:26.8.0

# --- подтверждение телефона обратным звонком (SMS.ru callcheck, ADR-0014) ---
# api_id из личного кабинета SMS.ru. Включает боевой канал; без ключа канал
# отвечает 503, а подтверждение доступно только SMS-кодом.
SMSRU_API_ID=<КЛЮЧ ИЗ ЛИЧНОГО КАБИНЕТА SMS.RU>
SMSRU_CALLCHECK_ENABLED=true
# Отправка кода по SMS (ADR-0026): в проде ВЫКЛЮЧЕНО — канал платный и требует договоров
# с операторами. Даже при `true` канал останется недоступным, пока не включён флаг
# `phone.sms` в админке (`PATCH /api/v1/admin/settings/phone`).
SMSRU_SMS_ENABLED=false
SMSRU_SMS_FROM=
# Публичный https-обработчик (регистрируется у провайдера через callback/add):
#   https://<домен>/api/v1/callbacks/smsru
```

> `DATABASE_URL`, `REDIS_HOST`, `KEYCLOAK_URL` для контейнеров переопределяются внутри `docker-compose.yml` на внутренние имена сервисов (`postgres`, `redis`, `keycloak`) — менять их в `.env` для контейнерного запуска не нужно. Ожидаемый issuer токенов (`KEYCLOAK_ISSUER`) при этом остаётся **публичным** и по умолчанию выводится из `KC_HOSTNAME` (см. §7 и ADR-0013).

---

## 4. Reverse-proxy (HTTPS)

Прод-compose намеренно не открывает порты наружу, поэтому перед app и Keycloak нужен reverse-proxy с TLS. Проще всего — **Caddy** (авто-Let's Encrypt). Создай `docker-compose.proxy.yml`:

```yaml
services:
  caddy:
    image: caddy:2-alpine
    container_name: app-caddy
    restart: always
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config
    networks:
      - app-network

volumes:
  caddy-data:
  caddy-config:
```

И `Caddyfile`:

```
api.example.com {
    reverse_proxy app:3001
}

auth.example.com {
    reverse_proxy keycloak:8080
}
```

Caddy подключается к той же `app-network` и ходит к контейнерам по именам.

---

## 5. Запуск

```bash
# Прод = базовый compose + prod-оверрайды (+ proxy)
docker compose \
  -f docker-compose.yml \
  -f docker-compose.prod.yml \
  -f docker-compose.proxy.yml \
  up -d
```

При первом старте контейнера Postgres автоматически выполнится `docker/postgres-init.sql`:
- создаст БД `keycloak` (для Keycloak);
- создаст схему `"user"` в БД `app` (нужно для Prisma multiSchema).

Проверь, что всё поднялось:

```bash
docker compose ps
docker compose logs -f keycloak   # дождись "started" (первый старт ~30–60 c)
```

> **Первый старт дополнительно собирает образ Keycloak** (`docker/keycloak/Dockerfile`,
> build step `kc.sh build`): нужно ~1 GB свободной RAM и несколько минут. Дальше образ
> берётся из кэша. Чтобы разделить шаги — `docker compose build keycloak` перед `up -d`.

---

## 6. Лимит памяти Keycloak (для 4 GB)

Базовый `docker-compose.yml` уже задаёт `mem_limit: 1g` и
`JAVA_OPTS_APPEND: "-XX:MaxRAMPercentage=70"` — heap ≈ 700 MB, а
`MaxRAMPercentage` считается от **лимита контейнера**, не от памяти хоста.
Для 4 GB VPS этого достаточно. Если нужно ужать сильнее — переопредели в
`docker-compose.prod.yml`:

```yaml
  keycloak:
    mem_limit: 768m
    environment:
      JAVA_OPTS_APPEND: "-XX:MaxRAMPercentage=70"
```

Без лимитов JVM взяла бы «сколько даёт ОС» и могла вызвать OOM на маленькой машине.

---

## 7. Первоначальная настройка Keycloak (разово)

1. Открой `https://auth.example.com`, войди как `KEYCLOAK_ADMIN` / `KEYCLOAK_ADMIN_PASSWORD`.
2. Создай realm `app` (должен совпадать с `KEYCLOAK_REALM`).
3. Создай confidential client `app-backend` (`KEYCLOAK_CLIENT_ID`):
   - Client authentication: **On**;
   - **Service accounts: On** — нужны для Admin API (создание пользователей, события);
   - в Client roles → `realm-management` выдай service account'у
     `manage-users`, `view-users`, `view-events`;
   - Direct access grants: **On** (используется `POST /auth/sign-in`);
   - Service accounts / нужные flows — по требованиям модуля auth.
4. Скопируй из вкладки **Credentials → Client secret**.
5. Включи CIBA для клиента `app-backend` — без него phone-регистрация/вход не смогут выдать токены
   (ADR-0015): **Advanced → CIBA** или атрибут `oidc.ciba.grant.enabled=true`.
   Адрес нашего канала аутентификации Keycloak берёт из окружения compose
   (`KC_SPI_CIBA_AUTH_CHANNEL__CIBA_HTTP_AUTH_CHANNEL__HTTP_AUTHENTICATION_CHANNEL_URI`),
   по умолчанию — `http://app-backend:${APP_PORT:-3001}/${APP_PATH_PREFIX:-api/v1}/internal/ciba/channel`.
   Эндпоинт внутренний: наружу его публиковать не нужно (доступен только из сети compose).
6. Для соц-входа (Phase 3, ADR-0016) нужны два объекта:
   - **публичный клиент `app-web`**: Client authentication **off**, Standard flow on, Valid redirect URIs = redirect URI
     фронта, Advanced → Proof Key for Code Exchange = **S256**. Им фронт идёт в authorization endpoint, а бэкенд
     обменивает код (`client_id` + `code_verifier`, секрета у публичного клиента нет);
   - **identity provider** (Identity providers → Add → Google/GitHub/…, либо Generic OIDC). Для OIDC-провайдера адреса
     задаются **по-разному для браузера и для контейнера**, иначе Keycloak падает с
     `Connect to localhost:8088 refused` (проверено спайком, `docs/research/social-login-broker-spike.md`):

     | Поле IdP | Значение | Почему |
     | --- | --- | --- |
     | `authorizationUrl` | публичный `https://<KC_HOSTNAME>/realms/<realm>/…` | редирект делает **браузер** |
     | `tokenUrl`, `userInfoUrl`, `jwksUrl` | внутренний `http://keycloak:8080/realms/<realm>/…` | вызовы делает **контейнер** Keycloak |
     | `issuer` | публичный `https://<KC_HOSTNAME>/realms/<realm>` | должен совпасть с `iss` в id-token |

   - **Review Profile** в flow `first broker login` — **отключить** (решение координатора Q7, 15.10.2026): пользователь
     не должен попадать на брендированную страницу Keycloak. Профиль импортируется молча, неполноту закрывают
     `needsContactCompletion` и статус `pending_verification` (см. `docs/adr/0016-social-login-providers.md`).
7. В **Realm settings → User profile** снять `required` у атрибута **`email`** (у `firstName`/`lastName` оставить).
   Иначе у phone-пользователя — а у него email нет по дизайну (ADR-0015) — **любой** password-grant падает с
   `invalid_grant / Account is not fully set up`: недоступны `POST /auth/reauth`, смена пароля и обычный вход по паролю.
   Проверка: `POST /realms/<realm>/protocol/openid-connect/token` с `grant_type=password` и логином такого
   пользователя должен отдавать токены, а не `invalid_grant`.
8. Там же (User profile) включить **`unmanagedAttributePolicy = ENABLED`**. Без этого Keycloak **молча отбрасывает**
   нестандартные атрибуты, и наши `phoneNumber` / `phoneVerified` (их пишет phone-регистрация, ADR-0015) не сохраняются.
   Проверка: `GET /admin/realms/<realm>/users/{id}` → в `attributes` видны `phoneNumber` и `phoneVerified`.
9. **Логин = стабильный handle (путь B, ADR-0017 ред.2).** `username` пользователя — не контакт, а `usr_<16 hex>`,
   который бэкенд генерирует сам при регистрации (`generateLoginHandle`). Поэтому **Realm settings → Login → User
   registration → Edit username обязан остаться ВЫКЛЮЧЕН** (`editUsernameAllowed=false`): логин неизменяем,
   переименований в реалме нет.
   Проверки: `PUT /admin/realms/<realm>/users/<id>` с новым `username` → `400 error-user-attribute-read-only`;
   `GET /admin/realms/<realm>/users?username=<handle>` находит пользователя, а запрос по телефону — нет.
   **Прод-реалм сидируется отдельно и не наследует dev-данные:** миграций логинов/контактов прод не касается, поэтому
   оставшийся в dev legacy-пользователь `test@test.com` (логин = email, стиль A) — осознанное исключение и в прод не поедет.
10. **`loginWithEmailAllowed = ON`** (`Realm settings → Login → Email as username`-семантика): вход по email должен
   резолвить пользователя по **атрибуту** `email`, потому что `username` теперь handle. Проверка: password-grant с
   `username=<email>` и паролем пользователя отдаёт токены, а не `invalid_grant`.
   Профиль: `email` редактируем админом (у роли admin есть `edit`), `phoneNumber` — нестандартный атрибут и редактируется
   благодаря `unmanagedAttributePolicy = ENABLED` (пункт 8). Без этого смена контакта в `contact-change` не запишется.
11. **Почта (ADR-0019): DashaMail.** Транзакционные письма с OTP-кодами (email-ветка `contact-change`) идут через
   DashaMail HTTP API. Прод-шаги:
   - домен отправителя добавлен и подтверждён (**DKIM + SPF**): иначе провайдер письмо не отправит, а журнал вернёт `code 34`;
   - `DASHAMAIL_API_KEY` и `DASHAMAIL_FROM_EMAIL` (опционально `DASHAMAIL_FROM_NAME`, `DASHAMAIL_API_BASE_URL`) в `.env`;
     **без ключа email-ветка `contact-change` отвечает `503`** и контакт не меняется (fail-closed);
   - **webhook провайдера минимум на `Bounced`/`dropped`** — «адрес отписан/пожаловался», «ящик переполнен»: хранить
     последний статус по нашему `message_id`, адрес получателя в логи не писать;
   - **realm SMTP Keycloak → DashaMail SMTP** (у провайдера есть SMTP API): тогда verify-email и сброс пароля идут тем же
     путём — один провайдер, один DKIM-домен, один прод-пункт;
   - комплаенс: адреса пользователей уходят третьей стороне (DashaMail — ФЗ-152, данные в РФ) → добавить в список
     обработчиков ПДн.

   Проверка: `POST /users/me/contact-change/request { "channel": "email", "newValue": "<свой ящик>" }` → письмо с кодом;
   при пустом `DASHAMAIL_API_KEY` в проде — `503`, контакт не изменён.
12. **Роль `admin` (ADR-0020).** Админские операции (`POST /users`, `GET /users/:id`, `PATCH /users/:id/profile|contacts`,
   `POST /users/:id/{email,phone}/verify`, `POST /users/:id/{suspend,activate}`, `DELETE /users/:id`) требуют
   realm-роль **`admin`**; `GET /users/me` и `/users/me/*` доступны без ролей.
   - Realm roles → **Create role** → `admin` (**роль реалма**, не client role);
   - Users → `<оператор>` → Role mapping → Assign role → `admin`;
   - проверка: в access-токене оператора `realm_access.roles` содержит `admin`, а админский запрос без роли отвечает
     `403 Forbidden`;
   - после выдачи роли нужен **новый токен** (вход или refresh) — роль берётся из JWT;
   - снятие роли действует **после истечения access-токена** (300 с); нужно немедленно — отозвать доступ
     (`RevokeUserAccessUseCase`, ADR-0018) и увести на повторный вход.
   Роль `manager` зарезервирована, в MVP не используется; встроенные роли (`offline_access`, `uma_authorization`,
   `default-roles-<realm>`) отфильтровываются и в нашей БД не хранятся.
13. **Смена контакта (`contact-change`): алерт и runbook (ADR-0017 §3).** Контакт живёт в двух системах, поэтому
   смена пишется в shadow-БД и в Keycloak. Штатный сбой Keycloak (не принял после 3 попыток) бэкенд отрабатывает сам:
   откатывает shadow, отвечает `503`, `changeToken` остаётся жив и повтор разрешён (`Retry-After`) — вмешательства
   это **не требует**.
   Вмешательство нужно, если в логах есть строка **`contact_change_failed (drift, manual fix required)`** — это значит,
   что не удался и откат, и shadow с Keycloak разошлись.
   - **алерт:** дежурному; в actionable-логе есть `kc=<sub>`, канал, `want` (что хотели) и `actual` (что в shadow) —
     **в маске**, полные контакты в логи не попадают (PII);
   - **как чинить:** либо **повторить смену** (пользователь после смены всё равно входит заново — доступ уже отозван),
     либо **синхронизировать сторону** вручную: Keycloak — `PUT /admin/realms/<realm>/users/<sub>` (обязательно
     передать `email`, `emailVerified`, `firstName`, `lastName`: `PUT` здесь **полная замена**, иначе поля затираются),
     shadow — `UPDATE "user"."users" SET ... WHERE keycloak_id = '<sub>'`;
   - после инцидента запись смены помечена `failed`: повторный `verify` **ничего не применяет**, нужен новый
     `cancel` → `request`;
   - **drift-детектор контактов** (ADR-0017 §3, §3a) работает по таймеру в самом приложении: раз в 30 минут сверяет
     shadow ↔ Keycloak (`CONTACT_DRIFT_DETECTOR_ENABLED=true`, `CONTACT_DRIFT_DETECTOR_INTERVAL_SECONDS=1800`).
     **Правило по типу поля:** значения контактов приводятся **Keycloak к shadow** (shadow — источник правды),
     а флаги подтверждения монотонны («true побеждает») — дочиняется отставшая сторона, в том числе **shadow**
     (маркер `contact_drift_flag_forwarded`: флаг подтвердил сам Keycloak, а событие до нас не доехало).
     ⚠️ **Следствие для поддержки: ручная правка контакта в Account Console будет откатана** — в пределах интервала
     (≤30 минут) детектор вернёт значение из shadow. Менять контакт нужно штатным flow `contact-change`, а не правкой
     в Keycloak; если правка нужна срочно — сначала выключить починку (`CONTACT_DRIFT_HEAL_ENABLED=false`);
   - **порядок включения на проде:** первый прогон — с `CONTACT_DRIFT_HEAL_ENABLED=false` (детектор только
     сообщает о расхождениях, ничего не записывая), дать ему пройти хотя бы раз и посмотреть объём дрейфа в сводке
     `contact drift scan done: scanned=… drifted=… healed=… failed=…`, и только потом включить починку
     (`CONTACT_DRIFT_HEAL_ENABLED=true`). Маркеры логов: `contact_drift_detected` / `contact_drift_healed` /
     `contact_drift_flag_forwarded` / `contact_drift_heal_failed` / `contact_drift_flag_forward_failed` /
     `contact_drift_identity_missing` (все — с масками, без PII);
   - `contact_drift_identity_missing` (в shadow есть пользователь, в Keycloak нет) автоматически **не лечим**:
     создание/удаление пользователей вне полномочий детектора — разбирается вручную (см. выше).
5. Впиши его в `.env` → `KEYCLOAK_CLIENT_SECRET` и перезапусти приложение:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d app
```

6. **Для email-регистрации (Phase 1)** в настройках realm дополнительно:
   - **Realm settings → Email**: SMTP реального провайдера (SES/SendGrid), From = ваш домен
     (в dev вместо этого поднимается Mailpit: `docker compose up -d mailpit`);
   - **Realm settings → Events → User events: On**, `Expiration` — с запасом
     (приложение читает события `VERIFY_EMAIL` через Admin Events API, см. ADR-0012);
   - **Realm settings → Security defenses → Password policy** (например
     `length(10) and notUsername`) — иначе `422 PasswordPolicyViolation` не возникнет.

7. **Тема входа и писем (ADR-0029) — применяется скриптом, сама не включается.**
   Образ Keycloak уже содержит тему `app` и скрипт (`docker/keycloak/`); после создания
   реалма запусти (идемпотентно, можно повторять):

```bash
docker compose exec -T keycloak /opt/keycloak/bin/setup-realm-ui.sh
```

   Скрипт выставляет `loginTheme=app`, `emailTheme=app`, русский язык
   (`defaultLocale=ru`, `supportedLocales=[ru,en]`), `displayName` и ссылку
   «← Вернуться на сайт» из `APP_SITE_URL`/`APP_SITE_NAME` (compose-переменные
   `keycloak.environment`, дефолты — `http://localhost:3000` и `App`), а также
   лимиты сессий 30/90 (`ssoSessionIdleTimeout=2592000`, `ssoSessionMaxLifespan=7776000`,
   `accessTokenLifespan=300`) — см. §12.
   Проверка: страница входа на русском с футером «← Вернуться на …»; письма Keycloak —
   с подписью и ссылкой на сайт. Пересборка образа Keycloak занимает ~40 с.

> **Issuer и публичный адрес.** Keycloak подписывает токены (`iss`) и генерирует ссылки в
> письмах от адреса, которым **себя считает** — `KC_HOSTNAME`. Приложение обращается к нему
> по внутреннему `KEYCLOAK_URL`, а ожидаемый `iss` задаётся отдельно переменной
> `KEYCLOAK_ISSUER` (в prod-compose по умолчанию выводится как
> `https://${KC_HOSTNAME}/realms/${KEYCLOAK_REALM}`). Держите `KC_HOSTNAME` равным
> публичному домену (`auth.example.com`) — тогда issuer будет
> `https://auth.example.com/realms/app`, ссылки из писем будут вести на ваш домен, а
> protected-эндпоинты не будут отдавать 401. Проверка и альтернативы — ADR-0013.

Подробности — [Developer Guide §16](./DEVELOPER_GUIDE.md#16-локальная-разработка).

---

## 8. Миграции базы данных

Образ приложения **не накатывает миграции на старте** (CMD = `node dist/main.js`). Выполни их вручную после первого запуска и после каждого деплоя с новыми миграциями:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  run --rm app npx prisma migrate deploy
```

Prisma CLI и `prisma.config.ts` присутствуют в образе, так что команда работает внутри контейнера.

---

## 9. Проверка работоспособности

```bash
# Health-чек приложения
curl https://api.example.com/api/v1/health

# Swagger
# https://api.example.com/api/v1/docs
```

`health` должен вернуть статус `ok` с проверками БД/Redis.

---

## 10. Обновление (новый деплой)

```bash
cd njs-server
git pull                                    # обновить compose/конфиги

docker compose -f docker-compose.yml -f docker-compose.prod.yml pull app   # вариант A: новый образ из GHCR
# или: docker compose ... build app          # вариант B: пересборка на месте

# применить новые миграции (если есть)
docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm app npx prisma migrate deploy

# перезапустить только приложение
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d app
```

CI собирает и тегирует образ как `ghcr.io/ivatutin/njs-server:latest` и `:<git-sha>` — для отката используй конкретный sha-тег.

---

## 11. Бэкап и обслуживание

```bash
# Бэкап БД (app + keycloak в одном кластере Postgres)
docker compose exec postgres pg_dumpall -U appuser > backup-$(date +%F).sql

# Восстановление
cat backup-YYYY-MM-DD.sql | docker compose exec -T postgres psql -U appuser

# Логи
docker compose logs -f app

# Освободить место (старые образы)
docker image prune -f
```

Данные живут в named volumes `pg-data`, `redis-data`, `caddy-data` — они переживают `docker compose down`. **Не запускай** `down -v` на проде: `-v` удаляет volumes вместе с данными.

> **Контракт auth и деплой.** Реализация шаблона покрывает замороженный контракт auth v1.12
> (`docs/auth-v1-contract.md`) **кроме версии v1.11** — та версия product-specific (заявки на
> получение ролей) и в шаблон не переносится; соответствующих эндпоинтов и кодов ошибок в
> шаблоне нет.

---

## 12. Долгая сессия: refresh 401/503 и лимиты Keycloak 30/90

**Настройки реалма `app` (долгая сессия, 09.12.2026):** применяются идемпотентным
`docker/keycloak/setup-realm-ui.sh` (вместе с темой; команда — §7 п.7) либо вручную
(Admin UI → Realm settings → Sessions):

| Параметр | Значение |
|---|---|
| `SSO Session Idle` | **2592000** с (30 дней) |
| `SSO Session Max` | **7776000** с (90 дней) |
| `Access Token Lifespan` | **300** с (5 минут) |

Бэкенд при `POST /auth/refresh` разделяет «токен мёртв» и «Keycloak недоступен»:

| Ответ | Когда | Что делает клиент |
|---|---|---|
| **401 `InvalidToken`** | Keycloak ответил `400 invalid_grant` — refresh протух/отозван | очистить сессию, вести на вход |
| **503 `Service Unavailable`** | Keycloak недоступен: 5xx, сеть, таймаут (10 с), ошибка конфигурации клиента | сессию сохранить, показать «нет связи», повторить |

Раньше любой сбой Keycloak отдавался как 401, и сетевой сбой выглядел как «сессия истекла».

---

## Чеклист пилотного деплоя

- [ ] Docker + Compose установлены, swap включён, ufw настроен
- [ ] Домены `api.*` и `auth.*` указывают на IP VPS
- [ ] `.env` заполнен сильными секретами, `NODE_ENV=production`
- [ ] Reverse-proxy (Caddy) выдаёт валидный HTTPS
- [ ] Стек поднят: `docker compose ps` — все healthy
- [ ] Keycloak realm/client настроены, `KEYCLOAK_CLIENT_SECRET` вписан
- [ ] SMS.ru callcheck (ADR-0014): `SMSRU_API_ID` заполнен, `SMSRU_CALLCHECK_ENABLED=true`, публичный `https`-обработчик `/api/v1/callbacks/smsru` зарегистрирован у провайдера
- [ ] `KC_HOSTNAME` = публичный домен `auth.*`, issuer согласован (ADR-0013); service account имеет `manage-users`/`view-users`/`view-events`
- [ ] SMTP для писем и User events включены (ADR-0012)
- [ ] `prisma migrate deploy` выполнен
- [ ] Настройки телефонных каналов (ADR-0026): `select scope, value, version from public.app_settings` → `phone|{"sms": false, "call": true}|1`; `GET /api/v1/settings/public` отдаёт `auth: true`, `default: "call"`; `POST /api/v1/auth/otp/send` отвечает **403 `VerificationChannelDisabled`** и в логах нет кодов
- [ ] Роль `admin` выдана хотя бы одному пользователю реалма `app` (иначе `/admin/settings` и вся админка отвечают 403: роль существует, но по умолчанию не назначена никому)
- [ ] `GET /api/v1/health` → `ok`
- [ ] Настроен бэкап Postgres (cron)
