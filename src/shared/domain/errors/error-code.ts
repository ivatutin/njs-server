/**
 * Реестр строковых кодов ошибок — транспортный контракт с клиентом.
 *
 * Значение из этого реестра попадает в поле `error` тела HTTP-ответа
 * (см. `AllExceptionsFilter`) и матчится клиентом **строго по строке**
 * (`matchError(err, ErrorCode.OTP_INVALID)`), а не по HTTP-статусу.
 *
 * Зеркало frontend-реестра `vue-app-base/src/shared/api/error-codes.ts`.
 * Версию контракта фиксирует `docs/auth-v1-contract.md` (актуальную версию всегда смотри в шапке
 * того файла: эта строка один раз уже устарела — ровно так и появляются «сверенные по памяти» расхождения).
 * Актуальная версия на 23.12.2026 — **v1.12**.
 *
 * Правила (совпадают с «Протокол расширения контракта ошибок» в контракте):
 * - имя — PascalCase без суффикса `Error`, схема `<Домен><Условие>`;
 * - один код = один HTTP-статус; если у кода есть `details`, форма описана;
 * - `DomainError.code` берёт значение отсюда, если код есть в реестре;
 * - новый код добавляется **в оба зеркальных реестра** (бэкенд + фронт):
 *   добавление аддитивно (клиент не ломается на неизвестном коде), а
 *   переименование или смена смысла — ломающее изменение контракта.
 */
export const ErrorCode = {
  // Auth / credentials
  INVALID_CREDENTIALS: 'InvalidCredentials',
  INVALID_TOKEN: 'InvalidToken', // v1.1: невалидный/просроченный/отозванный access или refresh

  // Users
  USER_NOT_FOUND: 'UserNotFound', // v1.1: пользователь не найден (404)

  // Contacts
  CONTACT_ALREADY_EXISTS: 'ContactAlreadyExists',
  CONTACT_NOT_FOUND: 'ContactNotFound',
  CONTACT_ALREADY_VERIFIED: 'ContactAlreadyVerified',
  INVALID_CONTACTS: 'InvalidContacts', // v1.1: нарушен инвариант контактов (422)

  // OTP
  OTP_INVALID: 'OtpInvalid',
  OTP_EXPIRED: 'OtpExpired',
  OTP_TOO_MANY_ATTEMPTS: 'OtpTooManyAttempts',
  OTP_RATE_LIMITED: 'OtpRateLimited',

  // Tokens
  VERIFICATION_TOKEN_INVALID: 'VerificationTokenInvalid',
  VERIFICATION_TOKEN_EXPIRED: 'VerificationTokenExpired',
  CHANGE_TOKEN_EXPIRED: 'ChangeTokenExpired',
  REAUTH_TOKEN_INVALID: 'ReauthTokenInvalid',
  REAUTH_TOKEN_EXPIRED: 'ReauthTokenExpired',

  // Business rules
  CONTACT_CHANGE_ALREADY_PENDING: 'ContactChangeAlreadyPending',
  PASSWORD_POLICY_VIOLATION: 'PasswordPolicyViolation',
  TERMS_NOT_ACCEPTED: 'TermsNotAccepted',

  // v1.9: телефонная авторизация выключена целиком — оба канала (`phone.sms` и
  // `phone.call`) выключены админом в настройках приложения (ADR-0026). 403.
  PHONE_AUTH_DISABLED: 'PhoneAuthDisabled',
  // v1.9: выключен конкретный канал подтверждения (403, `details.channel` = sms|call,
  // `details.reason` = channel_disabled|provider_not_configured). Другой канал при этом жив.
  VERIFICATION_CHANNEL_DISABLED: 'VerificationChannelDisabled',
  // v1.9: значение настройки не прошло схему раздела или инвариант (422, `details.reason`).
  SETTING_INVALID: 'SettingInvalid',
  // v1.9: раздел настроек изменён в другой сессии — устаревший `version` (409, `details.currentVersion`).
  SETTING_CONFLICT: 'SettingConflict',

  // v1.10: звонок по контакту ещё не зафиксирован провайдером (422, `details.retryAfter`) — шаг
  // подтверждения текущего контакта в мастере смены контакта (ADR-0017 ред. 5).
  CALL_VERIFICATION_PENDING: 'CallVerificationPending',
  // v1.10: попытка применить смену без подтверждения текущего контакта (422).
  OLD_CONTACT_NOT_VERIFIED: 'OldContactNotVerified',

  // v1.11 (заявки на доступ к ролям) — product-specific, в шаблон не переносится: 5 кодов
  // контракта v1.11 в этот реестр не добавляются (см. docs/auth-v1-contract.md, changelog v1.11).

  // v1.12: номер подтверждён (код/звонок), но аккаунта с ним нет (404). Отдаётся только
  // после предъявления verificationToken — anti-enumeration не нарушается.
  PHONE_NOT_REGISTERED: 'PhoneNotRegistered',

  // Транспорт / инфраструктура
  // v1.8: `Unauthorized` (401) — нет заголовка `Authorization`, пустой/битый токен. Отдаёт
  // глобальный `JwtAuthGuard` (выводится из имени `UnauthorizedError`); отдельного
  // DomainError-класса для кода не вводим. Отличать от `InvalidToken` (401 на
  // невалидный/просроченный/отозванный токен).
  UNAUTHORIZED: 'Unauthorized',
  // v1.5: не хватает роли для эндпоинта (403). Отдаёт `RolesGuard` с ввода RBAC (ADR-0020),
  // в реестре его не было — клиент не мог матчить 403 и обрабатывал «по статусу».
  FORBIDDEN: 'Forbidden',
  // v1.6: отказ инфраструктуры без доменного смысла (503) — Keycloak/провайдер недоступен.
  // Строку отдаёт NestJS (`ServiceUnavailableException`), до v1.6 клиент ловил только по статусу.
  SERVICE_UNAVAILABLE: 'Service Unavailable',
  // v1.7: имя не прошло **политику Keycloak** (422) — пусто там, где реалм требует
  // (`required: {"roles":["user"]}`), или запрещённые символы (`person-name-prohibited-characters`).
  // До v1.7 этот отказ маскировался под `ServiceUnavailable`: клиент предлагал «повторить позже»,
  // хотя повтор не помогает — нужно исправить имя.
  PROFILE_NAME_INVALID: 'ProfileNameInvalid',

  // Social / federated
  SOCIAL_AUTH_FAILED: 'SocialAuthFailed',
  PROVIDER_ACCOUNT_LINKED: 'ProviderAccountLinked',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
