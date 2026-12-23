/**
 * Порт «можно ли сейчас подтверждать телефон и каким каналом» (ADR-0026).
 *
 * Настройки живут в контексте `settings`, но спрашивают их три контекста:
 * `otp` (отправка кода / звонок), `auth` (регистрация и вход по телефону, смена
 * контакта). Импорт «модуль → модуль» запрещён, поэтому владелец настроек отдаёт
 * этот порт через shared kernel, а реализацию поставляет settings-модуль.
 *
 * `effective` ≠ `requested`: настройка может быть включена, но канал не заработает
 * без провайдера (в проде нет SMS-ключа, `SMSRU_CALLCHECK_ENABLED=false`). UI
 * показывает `effective`, чтобы не предлагать мёртвый канал, а админка — оба
 * значения и причину.
 */
export const PHONE_VERIFICATION_POLICY = Symbol('PHONE_VERIFICATION_POLICY');

/** Каналы доставки подтверждения (ключи раздела `phone` в настройках). */
export type PhoneVerificationChannel = 'sms' | 'call';

/** Способы подтверждения с точки зрения API (`method` в контракте). */
export type PhoneVerificationMethod = 'otp' | 'call';

/** Почему включённая настройка не действует. */
export type PhoneChannelDowngradeReason =
  | 'sms_provider_not_configured'
  | 'call_provider_not_configured';

export interface PhoneChannelsState {
  /** Что просил админ (значения из БД). */
  requested: Record<PhoneVerificationChannel, boolean>;
  /** Что реально работает (настройка ∩ доступность провайдера). */
  effective: Record<PhoneVerificationChannel, boolean>;
  /** Причины понижения `requested → effective`; пусто, когда всё действует. */
  reasons: PhoneChannelDowngradeReason[];
}

export interface PhoneVerificationPolicy {
  /** Состояние каналов: requested, effective и причины. */
  state(): Promise<PhoneChannelsState>;

  /** Доступна ли телефонная авторизация хотя бы одним каналом. */
  isPhoneAuthEnabled(): Promise<boolean>;

  /** Канал по умолчанию для UI: `call`, если он включён, иначе `otp`; `null` — телефон выключен. */
  defaultMethod(): Promise<PhoneVerificationMethod | null>;

  /**
   * Гейт «телефонные сценарии целиком».
   * @throws PhoneAuthDisabledError (403) — оба канала выключены.
   */
  assertPhoneAuthEnabled(): Promise<void>;

  /**
   * Гейт конкретного канала. `'otp'` проверяет `phone.sms`, `'call'` — `phone.call`.
   * @throws VerificationChannelDisabledError (403, `details.channel`).
   */
  assertChannel(method: PhoneVerificationMethod): Promise<void>;
}
