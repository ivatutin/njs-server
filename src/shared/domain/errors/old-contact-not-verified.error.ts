import { RuleViolationError } from './rule-violation.error';
import { ErrorCode } from './error-code';

/**
 * Попытка применить смену контакта, не подтвердив **текущий** контакт (шаг 1 мастера).
 * HTTP: 422 (контракт v1.10, ADR-0017 ред. 5).
 *
 * Инвариант ADR-0017 §6 (I2) сохранён: без подтверждения старого контакта смена
 * не применяется — теперь это отдельный явный шаг, а не «два кода за раз».
 */
export class OldContactNotVerifiedError extends RuleViolationError {
  readonly code = ErrorCode.OLD_CONTACT_NOT_VERIFIED;

  constructor(message: string = 'Current contact is not verified yet') {
    super(message);
  }
}
