import { ServiceUnavailableError } from '@shared/domain/errors/service-unavailable.error';

/**
 * Identity provider не принял изменение профиля — **не вина пользователя**
 * (контракт v1.6: `503 Service Unavailable`).
 *
 * Доменная ошибка (не NestJS HTTP-исключение): HTTP-ответ формирует `AllExceptionsFilter`
 * (503, `error: "Service Unavailable"`, message маскируется для 5xx, как и раньше).
 */
export class IdentityProfileUnavailableError extends ServiceUnavailableError {
  constructor(message = 'Profile could not be updated in the identity provider, retry is allowed') {
    super(message);
  }
}
