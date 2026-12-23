import { DomainError } from './domain.error';
import { ErrorCode } from './error-code';

/**
 * Отказ инфраструктуры без доменного смысла — HTTP 503 (контракт: клиент
 * матчит код, а не статус).
 *
 * Отдаёт контрактный код `Service Unavailable` (auth v1.6). NestJS-аналог —
 * `ServiceUnavailableException`, но это доменная ошибка и маппится через
 * `AllExceptionsFilter`.
 */
export class ServiceUnavailableError extends DomainError {
  // Явный код, а не имя класса: контрактная строка содержит пробел
  // (`Service Unavailable`), из имени класса она не выводится.
  readonly code: ErrorCode = ErrorCode.SERVICE_UNAVAILABLE;
}
