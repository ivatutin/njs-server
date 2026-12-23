import { z } from 'zod';

/**
 * Реестр разделов настроек — единственная точка правды о **форме** значений.
 *
 * Почему так (ADR-0026): колонка-на-настройку в БД плохо масштабируется (настроек
 * будет много), поэтому `public.app_settings` хранит строку-раздел с `jsonb`.
 * Типы возвращаются не схемой БД, а этим реестром: неизвестный ключ внутри раздела
 * отвергается (`.strict()`), а неизвестный `scope` — ошибка конфигурации, а не
 * «тихо пустая настройка».
 *
 * Новая настройка внутри раздела → новый ключ здесь (миграция **не** нужна);
 * новый раздел → новый ключ объекта (нужна строка в БД, но не миграция).
 */
export const SETTINGS_SCHEMA = {
  /**
   * Раздел `phone` (ADR-0026): какие каналы подтверждения телефона включены.
   * `sms` — код по SMS, `call` — обратный звонок.
   */
  phone: z.strictObject({
    sms: z.boolean(),
    call: z.boolean(),
  }),
} as const;

export type SettingScope = keyof typeof SETTINGS_SCHEMA;

export type SettingValue<S extends SettingScope> = z.infer<(typeof SETTINGS_SCHEMA)[S]>;

export type PhoneSettings = SettingValue<'phone'>;

/**
 * Значения раздела, если строки в БД нет (свежая база без миграции, ручное удаление):
 * телефонное подтверждение работает звонком, код по SMS выключен — ровно то
 * состояние, которое соответствует конфигурации по умолчанию (SMS-провайдера нет).
 */
export const SETTINGS_DEFAULTS: { readonly [S in SettingScope]: SettingValue<S> } = {
  phone: { sms: false, call: true },
};

/** Сужает строку из пути/БД до известного раздела. */
export function isSettingScope(value: unknown): value is SettingScope {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SETTINGS_SCHEMA, value);
}

/**
 * Валидирует сырое значение (из БД или из тела PATCH) схемой раздела.
 * `null` — значение не соответствует схеме: вызывающий сам решает, это отказ
 * (`422 SettingInvalid`) или откат к дефолтам (чтение повреждённой строки).
 */
export function parseSettingValue<S extends SettingScope>(
  scope: S,
  raw: unknown,
): SettingValue<S> | null {
  const parsed = SETTINGS_SCHEMA[scope].safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Причины, по которым значение отвергнуто или понижено (машинные, для `details.reason`). */
export const SETTING_REASONS = {
  /** `scope` в пути неизвестен реестру. */
  UNKNOWN_SCOPE: 'unknown_scope',
  /** Значение не прошло Zod-схему раздела. */
  SCHEMA_VIOLATION: 'schema_violation',
  /** Настройка включает канал, для которого нет провайдера. */
  SMS_PROVIDER_NOT_CONFIGURED: 'sms_provider_not_configured',
  CALL_PROVIDER_NOT_CONFIGURED: 'call_provider_not_configured',
} as const;
