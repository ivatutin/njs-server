import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeliveryAvailability } from '../../domain/phone-verification';
import { DeliveryAvailabilityPort } from '../../domain/ports/delivery-availability.port';

/**
 * Доступность каналов по конфигурации (ADR-0026).
 *
 * Настройка (`phone.sms`/`phone.call`) говорит, чего хочет приложение; здесь —
 * может ли платформа это исполнить:
 *
 * - **production**: канал доступен только при наличии реального провайдера
 *   (`SMSRU_API_ID` + явный `SMSRU_SMS_ENABLED` / `SMSRU_CALLCHECK_ENABLED`).
 *   Console-реализации в проде отказывают, поэтому «включить настройкой» мёртвый
 *   канал нельзя — админка получит `422 SettingInvalid`, а публичные настройки
 *   покажут канал выключенным;
 * - **development/test**: console-провайдеры рабочие (код печатается в лог, звонок
 *   «подтверждается» по таймеру), поэтому оба канала считаются доступными — иначе
 *   сценарии нельзя проверить на стенде вообще.
 */
@Injectable()
export class ConfigDeliveryAvailabilityService implements DeliveryAvailabilityPort {
  private readonly logger = new Logger(ConfigDeliveryAvailabilityService.name);

  constructor(private readonly config: ConfigService) {}

  channels(): DeliveryAvailability {
    const production = this.config.get<string>('app.nodeEnv') === 'production';
    const apiId = this.config.get<string>('smsru.apiId') ?? '';
    const smsEnabled = this.config.get<boolean>('smsru.smsEnabled') === true;
    const callcheckEnabled = this.config.get<boolean>('smsru.callcheckEnabled') === true;

    if (!production) return { sms: true, call: true };

    const availability = {
      sms: smsEnabled && apiId !== '',
      call: callcheckEnabled && apiId !== '',
    };

    if (!availability.sms && !availability.call) {
      this.logger.warn(
        'phone verification: no real provider configured (SMSRU_API_ID / SMSRU_SMS_ENABLED / ' +
          'SMSRU_CALLCHECK_ENABLED) — phone channels cannot be enabled from settings',
      );
    }

    return availability;
  }
}
