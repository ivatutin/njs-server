import { Injectable } from '@nestjs/common';
import { PhoneVerificationMethod } from '@shared/application/phone-verification-policy.interface';
import { PhoneVerificationPolicyService } from '../../services/phone-verification-policy.service';

/** Телефонный раздел публичных настроек: только то, что нужно UI для отрисовки. */
export interface PublicPhoneSettings {
  sms: boolean;
  call: boolean;
  /** Телефонная регистрация/вход доступны хотя бы одним каналом. */
  auth: boolean;
  /** Канал по умолчанию (`call` приоритетнее); `null` — телефон выключен. */
  default: PhoneVerificationMethod | null;
}

/** Ответ `GET /settings/public` (контракт v1.9). */
export interface PublicSettingsResult {
  phone: PublicPhoneSettings;
}

/**
 * Публичные настройки приложения (`GET /settings/public`, контракт v1.9).
 *
 * Отдаёт **effective** значения: клиент не должен предлагать канал, который
 * включён в БД, но не имеет провайдера. Кэшируется на минуту
 * (`Cache-Control` в контроллере), поэтому смена настройки доезжает до UI
 * с задержкой ≤ 60 с — для этих флагов это нормально.
 */
@Injectable()
export class GetPublicSettingsUseCase {
  constructor(private readonly policy: PhoneVerificationPolicyService) {}

  async execute(): Promise<PublicSettingsResult> {
    const { resolved } = await this.policy.resolved();

    return {
      phone: {
        sms: resolved.effective.sms,
        call: resolved.effective.call,
        auth: resolved.auth,
        default: resolved.defaultMethod,
      },
    };
  }
}
