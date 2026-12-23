import { RuleViolationError } from './rule-violation.error';
import { ErrorCode } from './error-code';

/**
 * Звонковый челлендж ещё не подтверждён провайдером (контракт v1.10, ADR-0017 ред. 5).
 * HTTP: 422, `details.retryAfter` — сколько секунд осталось до конца окна звонка.
 *
 * Отдельный код вместо `OtpExpired`: пользователь нажимал «проверить», ещё не позвонив,
 * и получал «OTP challenge expired or not found» — сообщение про код, которого в этом
 * сценарии нет. Теперь UI честно пишет «звонок пока не подтверждён».
 */
export class CallVerificationPendingError extends RuleViolationError {
  readonly code = ErrorCode.CALL_VERIFICATION_PENDING;

  constructor(retryAfterSeconds: number) {
    super('Call verification is not confirmed yet', { retryAfter: retryAfterSeconds });
  }
}
