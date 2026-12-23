export const OTP_RATE_LIMITER = Symbol('OTP_RATE_LIMITER');

/** Решение по лимитам: либо пропускаем, либо сообщаем, сколько секунд ждать. */
export type OtpRateLimitDecision =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Лимиты отправки OTP: cooldown на target, N в час на target, M в час на IP.
 * Реализация — счётчики в Redis с TTL.
 */
export interface OtpRateLimiter {
  consume(params: { target: string; ip?: string | null }): Promise<OtpRateLimitDecision>;

  /**
   * Сброс часового счётчика отправок на target после **успешного** подтверждения
   * (ADR-0011, поправка 27.10.2026).
   *
   * Зачем: квота защищает от спама и от платных промахов, а не от владельца номера.
   * Без сброса живой пользователь, который один раз ошибся номером или не дозвонился,
   * «должен» свои попытки до конца часа — и после серии неудач не может ни войти,
   * ни зарегистрироваться. Владение номером доказано → счётчик обнуляется.
   * Cooldown не сбрасывается: он защищает хранилище и провайдера от частых запросов.
   */
  reset(target: string): Promise<void>;
}
