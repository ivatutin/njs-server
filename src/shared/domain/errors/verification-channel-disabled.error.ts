import { ForbiddenError } from './forbidden.error';
import { ErrorCode } from './error-code';

/** Имя выключенного канала подтверждения телефона. */
export type PhoneVerificationChannelName = 'sms' | 'call';

/**
 * Выключен конкретный канал подтверждения телефона (`phone.sms` / `phone.call`),
 * либо настройкой, либо потому что у канала нет провайдера.
 * HTTP: 403, `details.channel` = `sms` | `call`.
 *
 * Разница в `details.reason`: `channel_disabled` (канал выключен админом) либо
 * `provider_not_configured` (провайдера нет — включать канал бессмысленно,
 * при включённом канале это ошибка конфигурации).
 */
export class VerificationChannelDisabledError extends ForbiddenError {
  readonly code = ErrorCode.VERIFICATION_CHANNEL_DISABLED;

  constructor(
    channel: PhoneVerificationChannelName,
    reason: 'channel_disabled' | 'provider_not_configured' = 'channel_disabled',
  ) {
    super(`Verification channel is disabled: ${channel}`, { channel, reason });
  }
}
