import { ForbiddenError } from './forbidden.error';
import { ErrorCode } from './error-code';

/**
 * Телефонная авторизация выключена целиком: **оба** канала (`phone.sms` и
 * `phone.call`) выключены админом в настройках приложения (ADR-0026).
 * HTTP: 403.
 *
 * Отличаем от `VerificationChannelDisabled` (403): там выключен конкретный канал,
 * а здесь переключаться некуда — остаётся email.
 */
export class PhoneAuthDisabledError extends ForbiddenError {
  readonly code = ErrorCode.PHONE_AUTH_DISABLED;

  constructor(message: string = 'Phone authentication is disabled') {
    super(message);
  }
}
