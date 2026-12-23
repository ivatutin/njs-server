import { RuleViolationError } from './rule-violation.error';
import { ErrorCode } from './error-code';

/**
 * Значение настройки не прошло схему раздела или его инвариант: неизвестный
 * `scope`, нарушение Zod-схемы либо включение канала без провайдера.
 * HTTP: 422, `details.reason` — машинная причина.
 *
 * Повтор не помогает: значение надо исправить, иначе админ включит канал,
 * увидит «сохранено», а коды не доставляются — настройка не должна врать.
 */
export class SettingInvalidError extends RuleViolationError {
  readonly code = ErrorCode.SETTING_INVALID;

  constructor(reason: string, message: string = `Setting is invalid: ${reason}`) {
    super(message, { reason });
  }
}
