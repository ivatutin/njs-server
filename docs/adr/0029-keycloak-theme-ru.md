# ADR 0029: Тема Keycloak — русский интерфейс и письма + возврат на сайт

- **Дата:** 2026-10-28
- **Статус:** Accepted
- **Связано:** ADR-0004 (Keycloak как IdP), ADR-0013 (issuer и публичный адрес)

## Контекст

Реалм работал на штатной теме без i18n: страница входа и письма Keycloak — на английском,
из входа нельзя вернуться на сайт, логотип ведёт на keycloak.org.

Требования владельца: страница входа и письма — на русском, из Keycloak есть ссылка
«вернуться на сайт», логотип ведёт на сайт приложения.

## Решение

**Тема `app`** в `docker/keycloak/themes/app/{login,email}` — наследует штатные
`keycloak`/`base` (разметка и валидация остаются штатными, переопределены только
футер и стили):

- `login/footer.ftl` — футер страницы входа «← Вернуться на сайт» (штатная точка
  расширения `base/login/footer.ftl`);
- `login/theme.properties` — `kcLogoLink` ведёт на сайт (а не на keycloak.org),
  `appSiteUrl`/`appSiteName` — адрес/имя для футера;
- `login/resources/css/app.css` — только тональность (ссылка в футере), layout не трогаем;
- `email/html/template.ftl` — **общий подвал html-писем** со ссылкой на сайт: одно место
  на все письма (`email-verification`, `executeActions` и будущие);
- `email/text/*.ftl` — text-версии писем с той же подписью.

**Русский — без своих переводов:** штатные `messages_ru.properties` Keycloak +
настройки реалма (`internationalizationEnabled=true`, `supportedLocales=[ru,en]`,
`defaultLocale=ru`).

**Применение — идемпотентный `docker/keycloak/setup-realm-ui.sh`** (`kcadm`):
`loginTheme=app`, `emailTheme=app`, i18n, `displayName` из `APP_SITE_NAME`.

**Параметры (тема не знает окружения — её параметризует скрипт):** `APP_SITE_URL` /
`APP_SITE_NAME` прокидываются в контейнер Keycloak через compose
(`keycloak.environment` + `.env.example`); `setup-realm-ui.sh` перезаписывает
`appSiteUrl`/`appSiteName`/`kcLogoLink` в `theme.properties` через `sed` — идемпотентно,
значения каждой инсталляции свои. Дефолты: `http://localhost:3000` (фронт-шаблон)
и `App`.

Тема и скрипт копируются в образ `docker/keycloak/Dockerfile`
(`COPY docker/keycloak/themes/` + `COPY --chown=keycloak:root setup-realm-ui.sh`,
exec-бит `+x` в git).

## Последствия

- **Тема не применяется сама** — после создания реалма нужно один раз запустить
  `docker compose exec -T keycloak /opt/keycloak/bin/setup-realm-ui.sh`
  (команды — в `docs/DEPLOYMENT.md` §7). Скрипт идемпотентен.
- Пересборка образа Keycloak занимает ~40 с — на это время вход недоступен
  (в тестовом периоде допустимо).
- Обновления Keycloak не ломают тему: переопределены только футер/стили,
  parent — штатная тема.

## Альтернативы

- **Свои переводы на русский** — отвергнуто: штатные `messages_ru.properties` покрывают
  всё, свои переводы пришлось бы догонять при каждом обновлении Keycloak.
- **Правки реалма «руками в консоли»** — невоспроизводимо при переустановке,
  заменено скриптом.
- **Генерация `theme.properties` на этапе сборки (build-args)** — требует пересборки
  образа при смене домена; `sed` в скрипте применяет значения на любом стенде
  без пересборки.

## Проверки

- Живой вход: страница входа на русском («Имя пользователя»/«Пароль»), подключён
  `css/app.css`, футер «← Вернуться на App», логотип ведёт на `APP_SITE_URL`;
  письмо Keycloak — с подписью и ссылкой на сайт; ошибок тем/FreeMarker в логах
  Keycloak нет.
