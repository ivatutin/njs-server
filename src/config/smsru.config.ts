import { registerAs } from '@nestjs/config';

/**
 * SMS.ru: два независимых сервиса под одним `api_id` (ADR-0014, ADR-0026).
 *
 * - `callcheck` — подтверждение номера обратным звонком (рабочий канал);
 * - `sms` — обычная отправка кода по SMS (по умолчанию **выключен** настройкой
 *   `phone.sms`; включается только вместе с `SMSRU_SMS_ENABLED=true`).
 *
 * Секрет (`api_id`) живёт только на бэкенде; формат провайдера не покидает
 * инфраструктурные адаптеры (`SmsRuCallcheckProvider`, `SmsRuSmsSender`).
 */
export default registerAs('smsru', () => ({
  apiId: process.env.SMSRU_API_ID ?? '',
  /** Боевой канал звонка включён? false → dev-заглушка (ADR-0014). */
  callcheckEnabled: process.env.SMSRU_CALLCHECK_ENABLED === 'true',
  /** Боевая отправка SMS включена? false → console-отправитель (fail-closed в проде). */
  smsEnabled: process.env.SMSRU_SMS_ENABLED === 'true',
  /** Подпись/имя отправителя для SMS (утверждается у оператора; пусто — дефолт провайдера). */
  smsFrom: process.env.SMSRU_SMS_FROM ?? '',
  /** База API провайдера: подменяется в тестах/локальных заглушках. */
  baseUrl: process.env.SMSRU_API_BASE_URL || 'https://sms.ru',
  /** Dev-заглушка: через сколько секунд «звонок» считается подтверждённым. */
  devConfirmAfterSeconds: parseInt(process.env.SMSRU_DEV_CONFIRM_AFTER_SECONDS || '15', 10),
}));
