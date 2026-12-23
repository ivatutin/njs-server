import { ConflictError } from './conflict.error';
import { ErrorCode } from './error-code';

/**
 * Раздел настроек изменён в другой сессии: присланный `version` устарел.
 * HTTP: 409, `details.currentVersion` — актуальная версия раздела, чтобы клиент
 * перечитал раздел и повторил правку, а не перетирал чужую.
 */
export class SettingConflictError extends ConflictError {
  readonly code = ErrorCode.SETTING_CONFLICT;

  constructor(currentVersion: number) {
    super('Setting was changed by another session', { currentVersion });
  }
}
