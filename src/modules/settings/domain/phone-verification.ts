import {
  PhoneChannelDowngradeReason,
  PhoneVerificationMethod,
} from '@shared/application/phone-verification-policy.interface';
import { PhoneSettings } from './settings.registry';

/** Доступность провайдеров доставки: настройка может быть включена, а канал — нет. */
export interface DeliveryAvailability {
  sms: boolean;
  call: boolean;
}

export interface ResolvedPhoneVerification {
  /** Что просил админ. */
  requested: PhoneSettings;
  /** Что реально работает. */
  effective: PhoneSettings;
  /** Почему включённая настройка не действует. */
  reasons: PhoneChannelDowngradeReason[];
  /** Телефонная авторизация доступна хотя бы одним каналом. */
  auth: boolean;
  /** Канал по умолчанию для UI: звонок приоритетнее кода. */
  defaultMethod: PhoneVerificationMethod | null;
}

/**
 * Инварианты раздела `phone` (ADR-0026) в одном месте:
 *
 * - `effective` = `requested ∩ доступность провайдера` — включённая настройка без
 *   провайдера не делает канал рабочим (иначе UI предложит мёртвую кнопку, а коды
 *   уйдут в лог);
 * - `auth` = хотя бы один **effective** канал; оба выключенных — телефонная
 *   регистрация и вход запрещены (403 `PhoneAuthDisabled`);
 * - канал по умолчанию — звонок (дешевле SMS), иначе код; `null` — телефон выключен.
 *
 * Чистая функция: ни БД, ни конфига — поэтому проверяется юнит-тестом на все
 * четыре состояния флагов.
 */
export function resolvePhoneVerification(
  requested: PhoneSettings,
  availability: DeliveryAvailability,
): ResolvedPhoneVerification {
  const reasons: PhoneChannelDowngradeReason[] = [];

  const smsEffective = requested.sms && availability.sms;
  if (requested.sms && !availability.sms) reasons.push('sms_provider_not_configured');

  const callEffective = requested.call && availability.call;
  if (requested.call && !availability.call) reasons.push('call_provider_not_configured');

  const effective: PhoneSettings = { sms: smsEffective, call: callEffective };

  return {
    requested: { sms: requested.sms, call: requested.call },
    effective,
    reasons,
    auth: smsEffective || callEffective,
    defaultMethod: callEffective ? 'call' : smsEffective ? 'otp' : null,
  };
}
