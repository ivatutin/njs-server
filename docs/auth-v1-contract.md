# Контракт Auth v1 — заморозка (v1.12, 28.10.2026)

## Принцип

Контракт — **единственная общая точка** фронта и бэка. Пока он не меняется, обе рабочие сессии независимы.

**Источник истины (спецификации живут в репозиториях, здесь — только маркер версии):**
- `vue-app-base/docs/integration-backend.md` § «Auth endpoints planned» — эндпоинты и DTO.
- `njs-server/docs/auth-suite-backend-checklist.md` — backend-обязанности.
- `vue-app-base/src/shared/api/error-codes.ts` — реестр кодов ошибок.

## Что заморожено (v1.12)

- **Пути и методы** эндпоинтов Phase 0–4.
- **Формы запроса/ответа (DTO)** — как в спецификациях.
- **Коды ошибок** (поле `error` в теле ответа) — совпадают с реестром фронта. Это главная точка сцепления.
- **Семантика anti-enumeration:** `sign-in`-purpose OTP, `forgot-password`, `verify-email/resend` → **всегда** 200/202.
- **Каналы подтверждения телефона (v1.2):** SMS-код (`POST /auth/otp/send` + `POST /auth/otp/verify`) и
  обратный звонок (`POST /auth/phone/call` + `GET /auth/phone/call/:challengeId`) — оба выдают
  **один и тот же** `verificationToken`, который затем предъявляется в существующие
  `POST /auth/sign-up/phone` / `POST /auth/sign-in/phone` без изменений.
- **Социальный вход (v1.3):** `GET /auth/providers`, `POST /auth/oidc/callback`,
  `POST /auth/providers/:id/callback` (`:id = 'telegram-widget'`; `telegram-bot` / `vkid` / `yandex` —
  **зарезервированы**, добавляются аддитивно отдельными предложениями).
- **Политика линковки (v1.3):** автоматическая привязка провайдера к существующему аккаунту по совпавшему
  контакту **запрещена** → `409 ProviderAccountLinked` (identity уже привязана) либо `409 ContactAlreadyExists`
  (контакт занят другим аккаунтом). Пользователь входит прежним способом; своего эндпоинта привязки в v1.3 нет.
- **Неполный социальный профиль (v1.3):** пользователь получает обычные токены + `needsContactCompletion: true`,
  но **статус аккаунта = `pending_verification`** — дальше работает существующая машина состояний фронта
  (`/system/account-status`). Новые scopes **не вводятся**.
- **`state` / PKCE (v1.3):** `codeVerifier` и `state` — **клиентские**; фронт обязан сверить `state` со своим
  сохранённым значением **до** вызова `POST /auth/oidc/callback`. Доказательство для бэкенда — сам успешный обмен `code`.
- **Выход со всех устройств (v1.4):** `POST /users/me/logout-all` (protected, **без тела**) → `204`.
  Гасит **все** сессии Keycloak (refresh-токены всех устройств) **и** ставит метку отзыва по `sub` — все выданные
  access-токены, **включая текущий**, перестают приниматься (`401`). **Без `X-Reauth-Token`** (операция не даёт
  захвата аккаунта и иначе недоступна passwordless-пользователям). Идемпотентно; отказ инфраструктуры → `503`
  без нового кода. Тело ответа **пустое** (провайдер не сообщает число погашенных сессий). `POST /auth/sign-out`
  не меняется.

- **Профиль: самостоятельное редактирование (v1.6):** `PATCH /users/me/profile` (protected, **без** `@Roles`) —
  тело `{ firstName?, lastName? }` (1–100, хотя бы одно), ответ `200 UserDto`. Меняет **свой** профиль;
  запись идёт **в Keycloak** (источник истины по имени) **и** в shadow-БД, иначе ближайшая синхронизация на входе
  откатит правку. Админский `PATCH /users/:id/profile` **не меняется** (остаётся `@Roles('admin')`).

- **Настройки телефонных каналов (v1.9, ADR-0026):** два флага продукта — `phone.sms` (код по SMS) и
  `phone.call` (обратный звонок), по умолчанию **`sms=false`, `call=true`**.
  - `GET /settings/public` (**public**) → `{ phone: { sms, call, auth, default } }`, значения **effective**
    (настройка ∩ наличие провайдера), `auth = sms || call`, `default = call ? 'call' : (sms ? 'otp' : null)`;
    кэшируется на минуту (`Cache-Control: public, max-age=60`).
  - `GET /admin/settings` (**`@Roles('admin')`**) → `{ phone: { requested, effective, reasons, version, updatedAt,
    updatedBy, default } }`; `reasons` — машинные строки (`sms_provider_not_configured`,
    `call_provider_not_configured`).
  - `PATCH /admin/settings/:scope` (**`@Roles('admin')`**, сейчас единственный `scope = 'phone'`) —
    тело `{ value, version }`, раздел меняется **целиком**; ответ — тот же вид, что у `GET /admin/settings`.
    Ошибки: `422 SettingInvalid` (`details.reason`), `409 SettingConflict` (`details.currentVersion`).
  - **Оба флага `false` ⇒ телефонная регистрация и вход выключены целиком:** `POST /auth/sign-up/phone`,
    `POST /auth/sign-in/phone`, `POST /users/me/contact-change/request` (channel=phone) отвечают
    `403 PhoneAuthDisabled`; выключенный канал по отдельности — `403 VerificationChannelDisabled`
    (`details.channel = sms|call`, `details.reason = channel_disabled|provider_not_configured`).
    **Email-путь (регистрация, вход, восстановление, смена email) не затрагивается.**
  - `POST /auth/phone/call`: поле `otpFallback` (форма не меняется) теперь **вычисляется** —
    `false`, когда SMS-канал выключен; фронт обязан скрыть «получить код вместо звонка».
  - **Смена контакта (расширение v1.3):** `POST /users/me/contact-change/request` принимает необязательный
    `method: 'otp'|'call'` (только для `channel='phone'`; по умолчанию — из настроек), ответ дополняется
    `newMethod`, `oldMethod`, `newCallTo`, `oldCallTo`; новый `GET /users/me/contact-change/:changeToken/status`
    (protected) отдаёт `newStatus`/`oldStatus` (`code|none|pending|verified|expired|failed`) для поллинга
    звонковых челленджей; `newCode` в `verify` становится **необязательным** (обязателен только при `method='otp'`).
    Существующие поля ответов `request`/`verify` не меняются.

- **Смена контакта — мастер из двух шагов (v1.10, ADR-0017 ред. 3):** подтверждение текущего и нового
  контакта разведены по разным вызовам, чтобы код на новый контакт не истекал, пока пользователь звонит
  со старого номера.
  - `POST /users/me/contact-change/verify-old` (protected) — тело `{ changeToken, oldCode? }`; подтверждает
    **только текущий** контакт: `oldCode` нужен при `oldMethod='otp'`, при `oldMethod='call'` код не передаётся
    (бэкенд спрашивает провайдера). Ответ `200 { oldVerified: true, alreadyVerified }` — идемпотентен.
    Ошибки: `422 CallVerificationPending` (`details.retryAfter` — секунды до конца окна звонка),
    `422 OtpInvalid/OtpExpired/OtpTooManyAttempts`, `422 ChangeTokenExpired`, `422 OldContactNotVerified`
    не возникает (это ошибка шага 2).
  - `POST /users/me/contact-change/verify` — теперь применяет смену **только после** шага 1: если
    `requiresOldChallenge=true` и шаг 1 не пройден, отвечает `422 OldContactNotVerified`. `oldCode` в теле
    принимается для обратной совместимости (старый клиент) и в этом случае сам закрывает шаг 1.
    `newCode` по-прежнему обязателен только при `newMethod='otp'`.
  - `POST /users/me/contact-change/resend` (protected) — тело `{ changeToken }`; перевыпускает подтверждение
    **нового** контакта (код письмом/SMS либо новый звонок — по сохранённому способу), не отменяя смену.
    Ответ `200 { newChallengeId, newMethod, newCallTo, expiresAt }`; лимиты OTP действуют
    (`422 OtpRateLimited`, `details.retryAfter`).
  - `GET /users/me/contact-change/:changeToken/status` **расширен**: `oldVerified`, `newVerified`,
    `newTargetMasked`, `oldTargetMasked`, `newCallTo`, `oldCallTo`, `expiresAt`.
  - **TTL челленджей смены контакта — 10 минут** (было 5), как TTL самой смены: двухшаговый сценарий не
    влезал в 5 минут, если текущий контакт подтверждается звонком. Звонковое окно провайдера не меняется.

- **Заявка на доступ к трансляциям (v1.11, ADR-0027):** пользователь просит роль `streamer`, админ решает;
  роль выдаётся **в Keycloak**, заявка живёт в нашей БД.
  - `POST /users/me/streamer-request` (protected) — тело `{ message?: string ≤500 }`;
    ответ `201 { id, status: 'pending', createdAt }`. Ошибки: `409 StreamerRoleAlreadyAssigned` (роль уже есть),
    `409 StreamerRequestAlreadyPending`, `422 StreamerRequestRateLimited` (`details.retryAfter` — кулдаун после
    отказа 24 ч либо исчерпанная суточная квота 3 заявки).
  - `GET /users/me/streamer-request` (protected) — `{ status: 'none'|'pending'|'approved'|'rejected'|'cancelled',
    streamerAssigned, canSubmit, cooldownSeconds, request: { id, message, decisionComment, createdAt, decidedAt } | null }`.
    Правила (можно ли подать, кулдаун, «`admin` включает `streamer`») считает **бэкенд**.
  - `POST /users/me/streamer-request/cancel` (protected) → `204`; нет активной заявки → `404 StreamerRequestNotFound`.
  - `GET /admin/streamer-requests?status=pending|approved|rejected|cancelled|all&cursor=&limit=20`
    (**`@Roles('admin')`**) → `{ items: [{ id, status, message, decisionComment, decidedBy, createdAt, decidedAt,
    user: { id, firstName, lastName, contactsMasked, registeredAt } | null }], nextCursor, totalPending }`.
    Контакты заявителя отдаются **в маске** (PII наружу не уходит).
  - `PATCH /admin/streamer-requests/:id` (**`@Roles('admin')`**) — тело `{ decision: 'approve'|'reject',
    comment? }`; для `reject` комментарий обязателен (400 при пустом), причина видна заявителю.
    Ответ `200 { id, status, decidedAt }`. `approve` идемпотентен; противоположное решение по уже решённой
    заявке → `409 StreamerRequestAlreadyDecided`; `503 Service Unavailable` — Keycloak недоступен, заявка
    осталась `pending`, повтор безопасен.
  - После `approve` роль появляется в **access-токене** только при следующем входе/refresh — это свойство JWT
    (ADR-0020), а не задержка синхронизации.

- **Anti-enumeration и «номер не зарегистрирован» (v1.12):** `POST /auth/sign-in/phone` для **подтверждённого**
  номера без аккаунта отвечает `404 PhoneNotRegistered` вместо `401 InvalidCredentials`.
  - Граница защиты не сдвинулась: код отдаётся только после того, как клиент предъявил валидный
    `verificationToken` (purpose `sign-in`, тот же номер) — то есть **доказал владение номером**. До этого
    момента поведение прежнее: challenge выдаётся одинаково для известного и неизвестного номера, а неверный
    код/протухший токен дают `401 InvalidCredentials` / `422 VerificationTokenExpired`.
  - Зачем: человек, честно прошедший звонок или код, получал «Неверные учётные данные» — сообщение про ввод,
    которого он не делал. Теперь UI пишет «Номер не зарегистрирован» и ведёт в регистрацию с этим номером.
  - `verificationToken` одноразовый и **потрачен** на попытку входа: при регистрации номер подтверждается
    заново (переиспользование токена — отдельное решение, вариант C, не входит).

## Реестр кодов ошибок (сцепление фронт ↔ бэк)

| Код | Когда |
|---|---|
| `InvalidCredentials` | неверные креды / неизвестный телефон при sign-in (единый ответ) |
| `ContactAlreadyExists` | регистрация занятого email/phone |
| `ContactNotFound` · `ContactAlreadyVerified` | операции с контактами |
| `PasswordPolicyViolation` | политика Keycloak (+ `details.message`) |
| `TermsNotAccepted` | `acceptedTerms !== true` |
| `OtpInvalid` · `OtpExpired` · `OtpTooManyAttempts` · `OtpRateLimited` | OTP send/verify |
| `VerificationTokenInvalid` · `VerificationTokenExpired` | phone sign-up/sign-in |
| `ReauthTokenInvalid` · `ReauthTokenExpired` | защищённые операции |
| `ChangeTokenExpired` · `ContactChangeAlreadyPending` | смена контактов |
| `InvalidToken` ⟵ *v1.1* | невалидный / просроченный / отозванный access или refresh (401) |
| `InvalidContacts` ⟵ *v1.1* | нарушен инвариант контактов: нет ни email, ни phone; прямая смена verified-контакта (422) |
| `UserNotFound` ⟵ *v1.1* | пользователь не найден (404; в основном админские операции) |
| `SocialAuthFailed` ⟵ *v1.3* | доказательство провайдера не прошло: просроченный `auth_date`, битая подпись, отказ обмена `code` (422) |
| `ProviderAccountLinked` ⟵ *v1.3* | federated identity уже привязана к другому нашему аккаунту (409) |
| `Forbidden` ⟵ *v1.5* | не хватает роли для эндпоинта (403). Отдаётся `RolesGuard`, например `{"error":"Forbidden","message":"Required role: admin"}`; в реестре отсутствовал |
| `ServiceUnavailable` ⟵ *v1.6* | отказ инфраструктуры без доменного смысла: Keycloak/провайдер недоступен (503). NestJS отдаёт `{"error":"Service Unavailable"}`; до v1.6 клиент ловил такие ответы по статусу |
| `ProfileNameInvalid` ⟵ *v1.7* | имя не прошло **политику Keycloak** (422): пусто там, где реалм требует (`required: {"roles":["user"]}`), или запрещённые символы (`person-name-prohibited-characters`). Повтор не поможет — надо исправить имя, поэтому **не 503** и **не retryable**. До v1.7 такой отказ приходил как `503 ServiceUnavailable` («повторите позже») |
| `Unauthorized` ⟵ *v1.8* | запрос без валидной аутентификации (401): нет заголовка `Authorization`, пустой/битый токен. Отдаётся `JwtAuthGuard` как `{"error":"Unauthorized"}`; в реестре отсутствовал — клиент различал 401 только по статусу. Отличать от `InvalidToken` (401 на невалидный/просроченный/отозванный токен) |
| `PhoneAuthDisabled` ⟵ *v1.9* | телефонная авторизация выключена целиком: **оба** канала (`phone.sms`, `phone.call`) выключены админом (403). Переключаться некуда — остаётся email |
| `VerificationChannelDisabled` ⟵ *v1.9* | выключен конкретный канал подтверждения (403), `details.channel` = `sms` \| `call`, `details.reason` = `channel_disabled` \| `provider_not_configured`. Другой канал при этом может работать |
| `SettingInvalid` ⟵ *v1.9* | значение настройки не прошло схему раздела или инвариант (`422`, `details.reason`: `unknown_scope`, `schema_violation`, `sms_provider_not_configured`, `call_provider_not_configured`). Повтор не поможет — надо исправить значение |
| `SettingConflict` ⟵ *v1.9* | раздел настроек изменён в другой сессии, присланный `version` устарел (`409`, `details.currentVersion`). Нужно перечитать раздел и повторить |
| `CallVerificationPending` ⟵ *v1.10* | звонок по контакту ещё не зафиксирован провайдером (`422`, `details.retryAfter` — секунды до конца окна). Не ошибка кода: нужно позвонить и подождать. Отдельный код введён потому, что раньше этот случай отдавался как `OtpExpired` («challenge not found»), хотя никакого кода в сценарии нет |
| `OldContactNotVerified` ⟵ *v1.10* | попытка применить смену контакта, не подтвердив **текущий** контакт (`422`). Клиент должен показать/выполнить шаг 1 (`verify-old`). Инвариант ADR-0017 §6 (I2) сохранён |
| `StreamerRequestAlreadyPending` ⟵ *v1.11* | у пользователя уже есть активная заявка на стрим (`409`). Это не ошибка для человека: клиент показывает статус вместо повторной подачи |
| `StreamerRoleAlreadyAssigned` ⟵ *v1.11* | роль `streamer` (или `admin`, который её включает) уже есть (`409`) — заявка не нужна, кнопку подачи не показываем |
| `StreamerRequestNotFound` ⟵ *v1.11* | заявки нет, она чужая или уже отменена (`404`) — например, повторная отмена |
| `StreamerRequestAlreadyDecided` ⟵ *v1.11* | по заявке уже принято решение, и новое **противоположно** прежнему (`409`); повтор того же решения идемпотентен |
| `StreamerRequestRateLimited` ⟵ *v1.11* | нельзя подать сейчас: кулдаун после отказа (24 ч) или исчерпана суточная квота 3 заявки (`422`, `details.retryAfter`). Форма ответа та же, что у лимитов OTP |
| `PhoneNotRegistered` ⟵ *v1.12* | номер **подтверждён** (код/звонок), но аккаунта с ним нет (`404`). Отдаётся только после предъявления `verificationToken` — anti-enumeration не нарушается. Клиент должен предложить регистрацию, а не «неверные данные» |

> Коды, помеченные *v1.1*, уже реализованы в бэкенде, но отсутствовали в реестре фронта — добавлены аддитивно.

> **v1.2 новых кодов не добавляет.** Терминальные состояния звонкового канала (`expired`, `failed`) отдаются
> как поле `status` при HTTP 200 — это состояние ресурса, а не ошибка клиента (см. changelog и решение).

> **v1.5 добавляет `Forbidden` — код, который бэкенд отдаёт с момента ввода RBAC** (ADR-0020), но которого не было
> в реестре: клиент не мог его матчить и обрабатывал 403 «по статусу». Код аддитивный, ничего не меняет.

> **v1.6 добавляет** (1) эндпоинт самостоятельного редактирования профиля `PATCH /users/me/profile` и (2) код
> `ServiceUnavailable` (503) — оба появились по итогам живой приёмки Phase 4 (фронт не мог изменить своё имя,
> а 5xx показывались общим текстом, потому что кода не было в реестре). Аддитивно, существующие пути не меняются.

> **v1.7 добавляет** код `ProfileNameInvalid` (422): отказ **политики имени** Keycloak (пусто/запрещённые символы)
> раньше маскировался под `503 ServiceUnavailable` — клиент показывал «повторите позже» и повторял заведомо
> безнадёжный запрос. Семантика: **повтор не поможет**, нужна правка имени. Аддитивно.

> **v1.8 добавляет** код `Unauthorized` (401): его отдаёт `JwtAuthGuard` при отсутствии/порче заголовка
> `Authorization`, но в реестре его не было — третья (после `Forbidden` и `ServiceUnavailable`) дырка того же
> класса. Аддитивно, поведение не меняется. `InvalidToken` остаётся для невалидного/просроченного/отозванного токена.

> **v1.9 добавляет** настройки телефонных каналов (ADR-0026) и 4 кода к ним. Причина: в проде канал «код по SMS»
> фактически не работал (`SMS_SENDER` = console-отправитель, коды уходили в журнал контейнера), а выключить его
> или включить обратно можно было только правкой env и рестартом. Теперь это runtime-настройка с админским
> эндпоинтом, а UI получает **effective**-состояние, поэтому мёртвый канал не предлагается. `otpFallback` меняет
> только **значение** (форма та же). Смена контакта расширена **аддитивно** (новые поля + новый GET).

> **v1.10 добавляет** мастер смены контакта: `POST /users/me/contact-change/verify-old`,
> `POST /users/me/contact-change/resend`, расширенный `GET .../status` и 2 кода (`CallVerificationPending`,
> `OldContactNotVerified`). Причина — живая приёмка: при добавлении email к phone-аккаунту оба подтверждения
> требовались одновременно, код на email (5 минут) истекал, пока пользователь звонил со старого номера, а
> «ещё не позвонил» приходило как `OtpExpired` («OTP challenge expired or not found») — сообщение про код,
> которого в сценарии нет. Повторной отправки не было: приходилось отменять смену и заново вводить пароль.
> Теперь шаги разведены (UI показывает один шаг), код можно перевыпустить без отмены, TTL челленджей —
> 10 минут. Обратная совместимость: старый `verify` с `oldCode` работает как раньше.

> Точный перечень и формулировки — в `error-codes.ts`; при расхождении истина там.

> **v1.11 добавляет** заявку на доступ к трансляциям (ADR-0027): 5 эндпоинтов
> (`POST/GET /users/me/streamer-request`, `POST …/cancel`, `GET /admin/streamer-requests`,
> `PATCH /admin/streamer-requests/:id`) и 5 кодов. Причина: роль `streamer` выдавалась **вручную в консоли
> Keycloak** — человек не мог попросить доступ, админ не видел очередь и не имел истории решений
> («кто, когда, почему»). Изменение аддитивное: существующие пути и коды не тронуты, `streamer`/`admin`
> в токене продолжают работать как раньше. Снятие роли в этой итерации **не** входит (опасная операция,
> требует отзыва доступа — отдельное решение).

> **v1.12 добавляет** код `PhoneNotRegistered` (404): `POST /auth/sign-in/phone` отдаёт его, когда номер
> **уже подтверждён** представленным `verificationToken`, но аккаунта с таким номером нет. Anti-enumeration
> сохранён: без доказанного владения номером ответ не меняется (challenge — как для известного номера,
> неверный код — `401 InvalidCredentials`). Причина: после честно пройденного звонка человек видел «Неверные
> учётные данные», хотя ошибки ввода не было; UI теперь предлагает регистрацию с тем же номером
> (решение `decisions/anti-enumeration-ux.md`).

## Что НЕ входит в контракт (свобода реализации)

- Внутреннее устройство: Redis-ключи, argon2id, структура NestJS-модулей, вызовы Keycloak Admin.
- Хранение токенов на фронте, способ рендеринга страниц.
- Версии библиотек и инфраструктуры (Node, Keycloak, Redis).

## Протокол расширения контракта ошибок

### Классификация изменения

| Тип | Пример | Ломает ли фронт | Версия |
|---|---|---|---|
| **Аддитивное** | новый код, которого раньше не было | Нет — клиент на неизвестный код показывает generic | `v1.x → v1.(x+1)` |
| **Семантическое** | существующий код меняет смысл или HTTP-статус | Да | согласованно |
| **Переименование / удаление** | `Xxx` → `Yyy` | Да | deprecation-окно |

### Инвариант, делающий аддитивные изменения безопасными

Клиент **никогда не ломается на неизвестном коде**: `matchError` → `false`, `getErrorMessage` → «Что-то пошло не так».
Это поведение зафиксировано в `error-codes.ts` и обязательно к сохранению. Благодаря ему новый код можно
выкатить на бэке **до** обновления фронта — сессии не блокируют друг друга.

### Правила добавления нового кода

1. Имя: PascalCase, без суффикса `Error`, схема `<Домен><Условие>` (`CallChallengeExpired`).
2. Один код = один HTTP-статус; если есть `details` — описать форму (пример: `OtpRateLimited` → `details.retryAfter`).
3. Код добавляется **в оба зеркальных реестра**: `njs-server/src/shared/domain/errors/error-code.ts`
   и `vue-app-base/src/shared/api/error-codes.ts` (+ `ERROR_MESSAGES`).
4. Обновляются этот файл и его changelog.

### Кто и как

1. Рабочая сессия **останавливается** и запрашивает изменение (сама реестр не правит).
2. Координатор: правит этот файл → версия `vN.(M+1)` + changelog → выдаёт задачу на обновление реестров обеим сторонам.
3. Обе сессии возобновляются с новой версией.

### Гардрейлы против тихого расхождения (drift)

- **Backend:** тест — каждый наследник `DomainError` даёт непустой `code`; список кодов зафиксирован снапшотом.
- **Frontend:** `ERROR_MESSAGES: Record<ErrorCode, string>` — компилятор требует сообщение на каждый код (уже есть).
- **Координатор:** при наблюдении сверять два реестра; расхождение → запись в [../status.md](status.md).

### Changelog

| Версия | Дата | Изменения |
|---|---|---|
| v1.0 | 02.10.2026 | Заморозка: коды из спеки auth-suite |
| v1.1 | 02.10.2026 | **Аддитивно** добавлены 3 уже реализованных кода: `InvalidToken`, `InvalidContacts`, `UserNotFound`. Требуется добавить их в фронтовый реестр (`ErrorCode` + `ERROR_MESSAGES`) |
| v1.2 | 14.10.2026 | **Аддитивно**: второй канал подтверждения телефона — `POST /auth/phone/call`, `GET /auth/phone/call/:challengeId`; **новых кодов нет** (терминальные состояния — `status` при 200). Формы `TokenPair` / `verificationToken` и существующие коды не меняются |
| v1.3 | 14.10.2026 | **Аддитивно (сужено)**: социальный вход — 3 эндпоинта (`GET /auth/providers`, `POST /auth/oidc/callback`, `POST /auth/providers/:id/callback`, `:id='telegram-widget'`), коды `SocialAuthFailed` (422) и `ProviderAccountLinked` (409); политика «без автопривязки»; неполный профиль → `pending_verification`. `telegram-bot` / `vkid` / `yandex` зарезервированы. **Реализация — вне скоупа Auth v1** (решение владельца) |
| v1.4 | 16.10.2026 | **Аддитивно**: `POST /users/me/logout-all` → `204` (выход со всех устройств — все сессии Keycloak + метка отзыва по `sub`; без reauth, без тела, идемпотентно, отказ инфраструктуры → `503`). Новых кодов нет, `POST /auth/sign-out` не меняется. Предложение бэкенд-сессии `auth-v1.4-logout-all.md` — принято |
| v1.5 | 19.10.2026 | **Аддитивно**: код `Forbidden` (403) — `RolesGuard` отдавал его с ввода RBAC (ADR-0020), но в реестре его не было (проверено живьём: `{"error":"Forbidden","message":"Required role: admin"}`). Нужен фронту для матчинга 403 и видео-сервису (`video-service/contract.md` §6). Поведение не меняется, эндпоинты не трогаются |
| v1.6 | 20.10.2026 | **Аддитивно**: (1) `PATCH /users/me/profile` — самостоятельное редактирование `firstName`/`lastName` (protected, без `@Roles`, запись в **Keycloak** + shadow; админский `/users/:id/profile` не меняется); (2) код `ServiceUnavailable` (503) — инфраструктурный отказ, ранее матчился только по статусу. Основание — живая приёмка Phase 4: пользователь не мог изменить своё имя, 5xx показывались общим текстом. Требует синхронизации имён при входе (`profile-name-sync`), иначе правка откатывается |
| v1.7 | 21.10.2026 | **Аддитивно**: код `ProfileNameInvalid` (422) — отказ **политики имени** Keycloak (`error-user-attribute-required`, `person-name-prohibited-characters`). Раньше приходил как `503 ServiceUnavailable`, и клиент предлагал повторить безнадёжный запрос. Триггер достижим из UI: DTO проверяет только длину 1–100 (`update-user-profile.dto.ts`), запрещённые символы отсекает уже Keycloak. Правило: **422 = исправь ввод, не повторяй** |
| v1.8 | 21.10.2026 | **Аддитивно**: код `Unauthorized` (401) — `JwtAuthGuard` отдаёт его при отсутствии/порче заголовка, в реестре его не было. Нашёл `videano-back` при реализации фазы 1 (запрос без `Authorization`). Код **уже отдаётся** (выводится из имени `UnauthorizedError`) — регистрируем явно; менять поведение не нужно |
| v1.9 | 27.10.2026 | **Аддитивно + runtime-политика**: настройки телефонных каналов (ADR-0026) — `GET /settings/public` (public, effective-значения), `GET /admin/settings` и `PATCH /admin/settings/:scope` (`@Roles('admin')`, оптимистичная блокировка `version`); 4 кода: `PhoneAuthDisabled` (403), `VerificationChannelDisabled` (403, `details.channel`), `SettingInvalid` (422), `SettingConflict` (409). Оба флага `false` ⇒ телефонный вход/регистрация недоступны (`403 PhoneAuthDisabled`), email-путь не затронут. `otpFallback` в `POST /auth/phone/call` становится вычисляемым (`false` при выключенном SMS). Смена контакта: необязательный `method` в `request`, новые поля `newMethod`/`oldMethod`/`newCallTo`/`oldCallTo`, `GET /users/me/contact-change/:changeToken/status`, `newCode` в `verify` становится необязательным. Основание: в проде SMS-канал был нефункциональным (console-отправитель печатал коды в лог), а управление каналами требовало правки env и рестарта. Реализовано в `videano-back`/`videano-front` (прод), порт в шаблоны — тех-долг |
| v1.10 | 27.10.2026 | **Аддитивно + ужесточение порядка**: мастер смены контакта (ADR-0017 ред. 3) — `POST /users/me/contact-change/verify-old` (подтверждение **текущего** контакта отдельным вызовом, идемпотентно), `POST /users/me/contact-change/resend` (перевыпуск подтверждения **нового** контакта без отмены смены), `GET .../status` расширен (`oldVerified`, `newVerified`, `newTargetMasked`, `oldTargetMasked`, `newCallTo`, `oldCallTo`, `expiresAt`); `verify` без пройденного шага 1 отвечает `422 OldContactNotVerified`, «звонок ещё не зафиксирован» — `422 CallVerificationPending` (`details.retryAfter`); TTL челленджей смены контакта 5 → 10 минут, запись смены хранит `oldVerified`/`callTo`. Основание — живая приёмка 27.10: добавление email к phone-аккаунту было невыполнимо без точного тайминга (код 5 минут, звонок со старого номера). Обратная совместимость: `verify` с `oldCode` работает как раньше. Миграций нет, новых переменных окружения нет |
| v1.11 | 28.10.2026 | **Аддитивно**: заявка на доступ к трансляциям (ADR-0027) — `POST/GET /users/me/streamer-request`, `POST /users/me/streamer-request/cancel`, `GET /admin/streamer-requests` и `PATCH /admin/streamer-requests/:id` (`@Roles('admin')`); коды `StreamerRequestAlreadyPending` (409), `StreamerRoleAlreadyAssigned` (409), `StreamerRequestNotFound` (404), `StreamerRequestAlreadyDecided` (409), `StreamerRequestRateLimited` (422, `details.retryAfter`). Одобрение идемпотентно выдаёт realm-роль `streamer` (порядок Keycloak → shadow → БД), контакты заявителя в админской очереди — в маске. Основание: роль выдавалась вручную в консоли, у модерации не было ни очереди, ни истории. Снятие роли не входит. Реализовано в `videano-back`/`videano-front` (прод), миграция `20261028120000_add_streamer_requests` |

| v1.12 | 28.10.2026 | **Аддитивно**: код `PhoneNotRegistered` (404) — `POST /auth/sign-in/phone` после **подтверждения владения номером** (`verificationToken` с purpose `sign-in`) сообщает, что аккаунта нет, вместо `401 InvalidCredentials`. Anti-enumeration не ослаблен: до подтверждения поведение прежнее. Front: на экране входа появляется переход «Зарегистрироваться с этим номером» (номер и вкладка передаются в регистрацию). Переиспользование токена для регистрации (вариант C) не входит. Реализовано в `videano-back`/`videano-front` (прод) |

