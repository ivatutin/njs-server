# Архитектура `njs-server`

Краткий обзор устройства приложения: модули, слои, события, ошибки и настройки.
Подробности — в [`DEVELOPER_GUIDE.md`](./DEVELOPER_GUIDE.md); обоснования решений — в [`adr/`](./adr/).

## Модули (bounded contexts)

| Модуль | Владеет | Наружу (shared-порты) |
|---|---|---|
| `user` | shadow-профиль пользователя, контакты, роли, жизненный цикл | `CONTACT_LOOKUP`, `USER_CONTACTS`, `USER_PROVISIONING` |
| `auth` | вход/регистрация, токены, пароли, смена контакта, отзыв доступа | `VERIFICATION_TOKEN_CONSUMER` (потребляет) |
| `otp` | OTP-челленджи, звонковый канал, письма/SMS | `OTP_CHALLENGES`, `VERIFICATION_TOKEN_CONSUMER`, `CONTACT_CHANGE_NOTIFIER` |
| `settings` | runtime-настройки приложения (телефонные каналы, ADR-0026) | `PHONE_VERIFICATION_POLICY` |

Правило изоляции: **модуль не импортирует другой модуль** — только shared kernel
(`src/shared/application/*.interface.ts`). Обмен фактами между контекстами — через
**доменные события** (`EVENT_BUS`): `UserCreated`, `EmailVerified`, `UserActivated`,
`auth.user-signed-in` и т.д.

## Слои (hexagonal)

```
interfaces/   HTTP: контроллеры, Zod-DTO, guards, mappers
application/  use cases + обработчики событий; зависит только от портов
domain/       сущности, value objects, события, ошибки, порты (репозитории)
infrastructure/  Prisma, Redis, Keycloak, SMS.ru, DashaMail, EventBus
```

- `domain/` **чист от фреймворков**: `grep -r "@nestjs\|prisma" src/modules/*/domain/` → пусто.
- `application/` зависит от портов (интерфейсов), а не от реализаций — заменяемость
  инфраструктуры без правок use cases.

## События

In-memory `EVENT_BUS` в `src/shared/infrastructure/event-bus/`: доменные события
публикуются после коммита в БД; при замене на RabbitMQ правятся только
инфраструктура и конфиг — domain/application не меняются.

## Ошибки и транспортный контракт

- Реестр кодов: `src/shared/domain/errors/error-code.ts` (контракт auth v1.12;
  версии, помеченные как product-specific, в шаблон не входят).
- `DomainError` → HTTP через `AllExceptionsFilter`: код в поле `error` тела,
  статус по базовому классу (`ForbiddenError` → 403, `ServiceUnavailableError` → 503, …).
- Клиент матчит ошибки **по строке**, а не по статусу — поэтому реестр фиксируется
  снапшот-тестом (`test/domain/errors/error-code.registry.spec.ts`).

## Настройки (ADR-0026)

`public.app_settings` (scope = строка, `value` = jsonb под Zod-схему) +
`public.settings_audit` (append-only). Наружу — `GET /settings/public` (effective),
админские `GET/PATCH /admin/settings` с оптимистичной блокировкой (`version`).
Гейты каналов — в use cases через порт `PHONE_VERIFICATION_POLICY`.

## Сопутствующие системы

- **Keycloak 26** — источник истины по идентичности (реалм `app`); shadow-БД хранит
  копию профиля. Расхождения лечит drift-детектор (ADR-0017 §3).
- **PostgreSQL 16** — shadow-пользователи (`user.users`), настройки (`public`).
- **Valkey 8** — черный список токенов, OTP-челленджи, лимиты, one-shot токены.
