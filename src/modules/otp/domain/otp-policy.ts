/**
 * Политика OTP-сервиса: всё, что зафиксировано контрактом Auth v1 или ADR-0011
 * (6 цифр, TTL 5 минут, ≤5 попыток, rate-limit 5/час на target и 10/час на IP,
 * cooldown 60 c). Держим значения в одном месте, чтобы адаптеры и use cases
 * не расходились в цифрах.
 *
 * Ред. 2 (27.10.2026): лимит на target поднят 3 → 5 (ADR-0011, «Поправка»),
 * счётчик сбрасывается после успешного подтверждения, а отказанная попытка
 * больше не расходует часовую квоту.
 */

/**
 * Канал доставки кода. Публичный API `/auth/otp/*` работает только с `phone` (DTO валидирует
 * канал), а `email` используется внутренними сценариями (смена контакта, ADR-0017/0019).
 */
export type OtpChannel = 'phone' | 'email';

/**
 * Сценарии, для которых выдаётся OTP. Список заморожен контрактом v1.0 —
 * расширение требует согласования (см. `docs/auth-v1-contract.md`).
 */
export const OTP_PURPOSES = [
  'sign-up',
  'sign-in',
  'verify-contact',
  'change-contact-old',
  'change-contact-new',
  'set-password',
] as const;

export type OtpPurpose = (typeof OTP_PURPOSES)[number];

/** Длина кода (всегда 6 цифр — фронт рендерит 6 сегментов). */
export const OTP_CODE_LENGTH = 6;

/** TTL челленджа: 5 минут (NIST SP 800-63B, ADR-0011). */
export const OTP_TTL_SECONDS = 300;

/** Максимум неверных попыток до лока челленджа. */
export const OTP_MAX_ATTEMPTS = 5;

/** Cooldown между отправками на один target. */
export const OTP_COOLDOWN_SECONDS = 60;

/** Rate-limit: не более 5 отправок в час на target (ADR-0011, поправка 27.10.2026). */
export const OTP_MAX_PER_TARGET_PER_HOUR = 5;

/** Rate-limit: не более 10 отправок в час с одного IP. */
export const OTP_MAX_PER_IP_PER_HOUR = 10;

/** TTL verificationToken, который выдаётся после успешного verify. */
export const VERIFICATION_TOKEN_TTL_SECONDS = 600;

/**
 * TTL челленджей смены контакта (ADR-0017 ред. 5, контракт v1.10).
 *
 * Отличается от TTL публичного OTP (5 минут): смена контакта — двухшаговый сценарий
 * (сначала подтверждается текущий контакт, часто звонком), и код на новый контакт
 * должен дожить до второго шага. Раньше код истекал раньше, чем пользователь успевал
 * пройти звонок, и повтор требовал начинать всё заново.
 */
export const CONTACT_CHANGE_CHALLENGE_TTL_SECONDS = 600;

/** Окно, в течение которого пользователь должен позвонить (ограничение провайдера). */
export const CALL_WINDOW_SECONDS = 300;

/** Минимальный интервал между обращениями к провайдеру по одному челленджу (троттлинг). */
export const CALL_POLL_MIN_SECONDS = 5;

/**
 * Каналы верификации телефона (ADR-0014): код по SMS и обратный звонок.
 * Активный челлендж на `(target, purpose)` — один на оба канала.
 */
export const VERIFICATION_METHODS = ['otp', 'call'] as const;

export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

/**
 * Состояния звонкового челленджа. Контракт v1.2 отдаёт их как поле `status`
 * при HTTP 200 — новых кодов ошибок не вводится.
 */
export const CALL_STATUSES = ['pending', 'verified', 'expired', 'failed'] as const;

export type CallStatus = (typeof CALL_STATUSES)[number];

export function isOtpPurpose(value: unknown): value is OtpPurpose {
  return typeof value === 'string' && (OTP_PURPOSES as readonly string[]).includes(value);
}
