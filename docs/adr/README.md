# Architecture Decision Records (ADR)

В этой папке зафиксированы **архитектурные решения** проекта — что и почему было выбрано, какие альтернативы рассматривались, и какие последствия следуют.

## Зачем

- **Историческая память.** Через год кто-то спросит: «почему мы используем Prisma, а не TypeORM?» — ответ в ADR, не нужно полагаться на память
- **Онбординг.** Новый разработчик понимает не только *что* сделано, но и *почему*
- **Дисциплина выбора.** Когда решение записывается, оно обдумывается серьёзнее. Снижает рандом архитектурных решений
- **База для пересмотра.** Если контекст меняется (например, появились новые требования к скейлингу) — ADR содержит критерии «когда пересмотреть»

## Формат

Используем упрощённую версию [Michael Nygard format](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions):

```
# ADR NNNN: Заголовок (что выбрано)

- Дата
- Статус: Proposed | Accepted | Superseded | Deprecated

## Контекст
Какая проблема, какие требования.

## Решение
Что мы выбрали.

## Последствия
Что хорошего, что плохого, mitigation для проблем.

## Альтернативы
Что рассматривали, почему отказались.

## Ссылки
External resources.
```

## Правила работы с ADR

1. **Одно решение = один файл.** Не пихать несколько решений в один документ.
2. **Имя файла:** `NNNN-kebab-case-title.md` с **нумерацией с ведущими нулями** (`0001-`, `0002-`, ...) — для естественной сортировки.
3. **После статуса `Accepted` файл становится immutable.** Если решение пересматривается:
   - Создать **новый** ADR с противоположным решением (или с уточнением)
   - В старом ADR поставить `Status: Superseded by ADR NNNN`
4. **Размер:** 1-3 страницы. Если получается больше — это не ADR, а проектная документация.
5. **PR ADR создаётся отдельно от кода.** Решение обсуждается, потом реализуется.

## Когда писать ADR

✅ **Писать ADR для:**
- Выбора фреймворка / ORM / IdP / message broker'а
- Архитектурного стиля (монолит vs микросервисы, событийная модель)
- Существенных правил, влияющих на структуру проекта (defense in depth, hexagonal layers)
- Решений, которые **сложно откатить** (миграция данных, выбор хранилища)
- Решений с компромиссом (мы выбрали X, потеряли Y — почему это ОК)

❌ **НЕ писать ADR для:**
- Стилистики кода (это в `.eslintrc` и CONTRIBUTING)
- Имён переменных
- Минорных рефакторингов
- Очевидных решений без альтернатив (используем git, используем PostgreSQL)

---

## Index

| № | Title | Status |
|---|---|---|
| [0001](./0001-modular-monolith-over-microservices.md) | Modular Monolith вместо микросервисов | Accepted |
| [0002](./0002-hexagonal-architecture.md) | Hexagonal Architecture (Ports & Adapters) | Accepted |
| [0003](./0003-prisma-over-typeorm.md) | Prisma вместо TypeORM | Accepted |
| [0004](./0004-keycloak-as-identity-provider.md) | Keycloak как Identity Provider | Accepted |
| [0005](./0005-zod-for-validation.md) | Zod для валидации DTO и env | Accepted |
| [0006](./0006-defense-in-depth-for-invariants.md) | Defense in Depth для доменных инвариантов | Accepted |
| [0007](./0007-swc-builder-over-tsc.md) | SWC builder вместо tsc | Accepted |
| [0008](./0008-node-24-lts-and-strict-npm-ci.md) | Node.js 24 LTS + строгий `npm ci` | Accepted |
| [0009](./0009-keycloak-26-optimized-image.md) | Keycloak 26 и оптимизированный образ (build step) | Accepted |
| [0010](./0010-valkey-over-redis.md) | Valkey 8 вместо Redis 7 | Accepted |
| [0011](./0011-otp-storage-hashing-and-limits.md) | OTP: Redis, argon2id, лимиты, anti-enumeration | Accepted |
| [0012](./0012-email-verification-signal.md) | Как узнаём о VERIFY_EMAIL (Admin Events + доменное событие) | Accepted |
| [0013](./0013-keycloak-issuer-and-public-url.md) | Issuer Keycloak и публичный адрес (KC_HOSTNAME vs KEYCLOAK_URL) | Accepted |
| [0014](./0014-phone-verification-otp-and-call.md) | Верификация телефона: SMS-код + обратный звонок (SMS.ru callcheck) | Accepted |
| [0015](./0015-ciba-token-minting.md) | CIBA: минт токенов для phone-пользователей | Accepted |
| [0016](./0016-social-login-providers.md) | Социальный вход: провайдеры (вне скоупа Auth v1) | Accepted |
| [0017](./0017-contact-change.md) | Смена контакта: синхронизация Keycloak и shadow-БД (ред. 5 — мастер из двух шагов) | Accepted |
| [0018](./0018-access-token-revocation.md) | Отзыв access-токенов (метка по `sub`) | Accepted |
| [0019](./0019-email-delivery-channel.md) | Email-канал: DashaMail + console-отправитель | Accepted |
| [0020](./0020-authorization-realm-roles.md) | Авторизация realm-ролями (RBAC, денлист встроенных ролей) | Accepted |
| [0026](./0026-product-settings-phone-channels.md) | Настройки приложения — флаги телефонных каналов (SMS/звонок) | Accepted |
| [0028](./0028-logging-and-audit.md) | Логирование и аудит: политика, ротация, разделение задач (шаг 1) | Accepted |
| [0029](./0029-keycloak-theme-ru.md) | Тема Keycloak: русский интерфейс и письма + возврат на сайт | Accepted |

> **Контракт и шаблон.** Нумерация ADR может иметь пропуски (0021–0025, 0027, 0030+):
> такие решения — product-specific и в шаблон не переносятся; в реестре ошибок и в коде
> шаблона им соответствия нет (см. `docs/auth-v1-contract.md`, changelog v1.11).
