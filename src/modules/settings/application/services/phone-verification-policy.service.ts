import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PhoneChannelsState,
  PHONE_VERIFICATION_POLICY,
  PhoneVerificationMethod,
  PhoneVerificationPolicy,
} from '@shared/application/phone-verification-policy.interface';
import { PhoneAuthDisabledError } from '@shared/domain/errors/phone-auth-disabled.error';
import { VerificationChannelDisabledError } from '@shared/domain/errors/verification-channel-disabled.error';
import {
  resolvePhoneVerification,
  ResolvedPhoneVerification,
} from '../../domain/phone-verification';
import {
  APP_SETTINGS_REPOSITORY,
  AppSettingsRecord,
  AppSettingsRepository,
} from '../../domain/ports/app-settings.repository.port';
import {
  DELIVERY_AVAILABILITY,
  DeliveryAvailabilityPort,
} from '../../domain/ports/delivery-availability.port';
import {
  parseSettingValue,
  SETTINGS_DEFAULTS,
  SETTING_REASONS,
} from '../../domain/settings.registry';

/**
 * Реализация shared-порта `PHONE_VERIFICATION_POLICY` (ADR-0026).
 *
 * Единственное место, где настройка (`phone.sms`/`phone.call`), доступность
 * провайдера и правила раздела сводятся в одно решение. Потребители (`otp`, `auth`)
 * не знают ни про БД, ни про env — только про этот порт.
 *
 * Отказ чтения настроек не маскируется под «выключено»: наружу летит ошибка
 * инфраструктуры (503), а не 403 — иначе клиент предложил бы пользователю
 * недоступный вход, хотя на самом деле сломана база.
 */
@Injectable()
export class PhoneVerificationPolicyService implements PhoneVerificationPolicy {
  private readonly logger = new Logger(PhoneVerificationPolicyService.name);

  constructor(
    @Inject(APP_SETTINGS_REPOSITORY) private readonly settings: AppSettingsRepository,
    @Inject(DELIVERY_AVAILABILITY) private readonly availability: DeliveryAvailabilityPort,
  ) {}

  async state(): Promise<PhoneChannelsState> {
    const { resolved } = await this.resolved();
    return {
      requested: resolved.requested,
      effective: resolved.effective,
      reasons: resolved.reasons,
    };
  }

  async isPhoneAuthEnabled(): Promise<boolean> {
    return (await this.resolved()).resolved.auth;
  }

  async defaultMethod(): Promise<PhoneVerificationMethod | null> {
    return (await this.resolved()).resolved.defaultMethod;
  }

  async assertPhoneAuthEnabled(): Promise<void> {
    const { resolved } = await this.resolved();
    if (!resolved.auth) throw new PhoneAuthDisabledError();
  }

  async assertChannel(method: PhoneVerificationMethod): Promise<void> {
    const { resolved } = await this.resolved();
    const channel = method === 'otp' ? 'sms' : 'call';
    if (resolved.effective[channel]) return;

    throw new VerificationChannelDisabledError(
      channel,
      resolved.requested[channel] ? 'provider_not_configured' : 'channel_disabled',
    );
  }

  /** Разрешённое состояние раздела `phone` вместе со строкой БД (нужна админке для `version`). */
  async resolved(): Promise<{
    resolved: ResolvedPhoneVerification;
    record: AppSettingsRecord<'phone'> | null;
  }> {
    const record = await this.settings.get('phone');

    // Строки нет — дефолты реестра (свежая БД). Строка есть, но повреждена
    // (правили psql руками) — тоже дефолты + error-лог: fail-closed по SMS,
    // а телефон целиком выключится сам, если провайдера звонка нет.
    const requested = record ? parseSettingValue('phone', record.value) : SETTINGS_DEFAULTS.phone;
    if (record && !requested) {
      this.logger.error(
        `settings: scope=phone has invalid value (${SETTING_REASONS.SCHEMA_VIOLATION}), falling back to defaults`,
      );
    }

    return {
      resolved: resolvePhoneVerification(
        requested ?? SETTINGS_DEFAULTS.phone,
        this.availability.channels(),
      ),
      record,
    };
  }
}

export { PHONE_VERIFICATION_POLICY };
