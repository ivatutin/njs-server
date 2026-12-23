import { DeliveryAvailability } from '../phone-verification';

export const DELIVERY_AVAILABILITY = Symbol('DELIVERY_AVAILABILITY');

/**
 * Доступность провайдеров подтверждения (ADR-0026).
 *
 * Настройка отвечает на вопрос «хотим ли мы этот канал», доступность — «можем ли».
 * Второй ответ приходит из конфигурации (`SMSRU_API_ID`, `SMSRU_SMS_ENABLED`,
 * `SMSRU_CALLCHECK_ENABLED`), поэтому в проде канал без ключа не может быть
 * включён настройкой: админка получит `422 SettingInvalid`, а публичные настройки
 * покажут канал выключенным.
 */
export interface DeliveryAvailabilityPort {
  channels(): DeliveryAvailability;
}
