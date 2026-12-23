import { Inject, Injectable, Logger } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import { SettingInvalidError } from '@shared/domain/errors/setting-invalid.error';
import {
  APP_SETTINGS_REPOSITORY,
  AppSettingsRecord,
  AppSettingsRepository,
} from '../../../domain/ports/app-settings.repository.port';
import {
  DELIVERY_AVAILABILITY,
  DeliveryAvailabilityPort,
} from '../../../domain/ports/delivery-availability.port';
import {
  isSettingScope,
  parseSettingValue,
  PhoneSettings,
  SETTING_REASONS,
  SettingScope,
} from '../../../domain/settings.registry';
import { UpdateSettingCommand } from './update-setting.command';

/**
 * Запись раздела настроек (`PATCH /admin/settings/:scope`, контракт v1.9).
 *
 * Порядок проверок — от «дёшево» к «дорого»: известен ли раздел → проходит ли
 * значение Zod-схему → выполняются ли инварианты раздела → атомарная запись с
 * проверкой версии. Инварианты важны: включить `phone.sms` без провайдера нельзя,
 * иначе настройка врёт («включено»), а коды не доставляются — вызывающий получит
 * `422 SettingInvalid` с машинной причиной, а не «сохранено».
 *
 * «Оба канала выключены» — **разрешённое** состояние: это и есть требование
 * «выключить телефонную авторизацию целиком» (403 `PhoneAuthDisabled` на входе).
 */
@Injectable()
export class UpdateSettingUseCase implements UseCase<UpdateSettingCommand, AppSettingsRecord> {
  private readonly logger = new Logger(UpdateSettingUseCase.name);

  constructor(
    @Inject(APP_SETTINGS_REPOSITORY) private readonly settings: AppSettingsRepository,
    @Inject(DELIVERY_AVAILABILITY) private readonly availability: DeliveryAvailabilityPort,
  ) {}

  async execute(cmd: UpdateSettingCommand): Promise<AppSettingsRecord> {
    if (!isSettingScope(cmd.scope)) {
      throw new SettingInvalidError(
        SETTING_REASONS.UNKNOWN_SCOPE,
        `Unknown settings scope: ${cmd.scope}`,
      );
    }

    const scope = cmd.scope;
    const parsed = parseSettingValue(scope, cmd.value);
    if (!parsed) {
      throw new SettingInvalidError(
        SETTING_REASONS.SCHEMA_VIOLATION,
        `Value does not match the "${scope}" settings schema`,
      );
    }

    this.assertInvariants(scope, parsed);

    const saved = await this.settings.update({
      scope,
      value: parsed,
      expectedVersion: cmd.expectedVersion,
      actor: cmd.actor,
    });

    // Пишем факт изменения без значений: jsonb-снимок и так лежит в settings_audit.
    this.logger.log(
      `settings updated scope=${scope} version=${saved.version} actor=${cmd.actor ?? 'system'}`,
    );

    return saved;
  }

  /** Инварианты раздела. Пока раздел один (`phone`), но проверка живёт рядом со схемой. */
  private assertInvariants(scope: SettingScope, value: unknown): void {
    if (scope !== 'phone') return;

    const phone = value as PhoneSettings;
    const availability = this.availability.channels();

    if (phone.sms && !availability.sms) {
      throw new SettingInvalidError(
        SETTING_REASONS.SMS_PROVIDER_NOT_CONFIGURED,
        'SMS channel cannot be enabled: no SMS provider is configured',
      );
    }
    if (phone.call && !availability.call) {
      throw new SettingInvalidError(
        SETTING_REASONS.CALL_PROVIDER_NOT_CONFIGURED,
        'Call channel cannot be enabled: call provider is not configured',
      );
    }
  }
}
