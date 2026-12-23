import { ServiceUnavailableError } from '@shared/domain/errors/service-unavailable.error';

/** Сколько секунд просим подождать перед повтором смены контакта (`Retry-After`). */
export const CONTACT_CHANGE_RETRY_AFTER_SECONDS = 5;

/**
 * `503` от `contact-change/verify` в ситуации **B2-1** (ADR-0017 §3, временная недоступность):
 * операция **не применена** (или полностью откачена), `changeToken` жив, повтор разрешён.
 *
 * Доменная ошибка: HTTP-статус 503 и тело формирует `AllExceptionsFilter`, а `Retry-After`
 * (5 с, `retryAfterSeconds`) выставляет `applyRetryAfterHeader` в контроллере.
 */
export class ContactChangeUnavailableError extends ServiceUnavailableError {
  constructor(readonly retryAfterSeconds: number = CONTACT_CHANGE_RETRY_AFTER_SECONDS) {
    super('Contact change could not be applied, retry is allowed');
  }
}
