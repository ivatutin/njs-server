import { Global, Module } from '@nestjs/common';
import { PHONE_VERIFICATION_POLICY } from '@shared/application/phone-verification-policy.interface';
import { GetAdminSettingsUseCase } from './application/use-cases/get-admin-settings/get-admin-settings.use-case';
import { GetPublicSettingsUseCase } from './application/use-cases/get-public-settings/get-public-settings.use-case';
import { UpdateSettingUseCase } from './application/use-cases/update-setting/update-setting.use-case';
import { PhoneVerificationPolicyService } from './application/services/phone-verification-policy.service';
import { APP_SETTINGS_REPOSITORY } from './domain/ports/app-settings.repository.port';
import { DELIVERY_AVAILABILITY } from './domain/ports/delivery-availability.port';
import { ConfigDeliveryAvailabilityService } from './infrastructure/delivery/config-delivery-availability.service';
import { PrismaAppSettingsRepository } from './infrastructure/persistence/prisma-app-settings.repository';
import { AdminSettingsController } from './interfaces/http/admin-settings.controller';
import { SettingsController } from './interfaces/http/settings.controller';

/**
 * Контекст настроек приложения (ADR-0026).
 *
 * `@Global` осознанно: наружу отдаётся shared-порт `PHONE_VERIFICATION_POLICY`, который
 * нужен `otp` (отправка кода / звонок) и `auth` (регистрация, вход, смена контакта).
 * Так потребители зависят от порта, а не от модуля — правило «модуль → модуль запрещён»
 * сохраняется, как у `CONTACT_LOOKUP`/`OTP_CHALLENGES`.
 */
@Global()
@Module({
  controllers: [SettingsController, AdminSettingsController],
  providers: [
    { provide: APP_SETTINGS_REPOSITORY, useClass: PrismaAppSettingsRepository },
    { provide: DELIVERY_AVAILABILITY, useClass: ConfigDeliveryAvailabilityService },
    PhoneVerificationPolicyService,
    { provide: PHONE_VERIFICATION_POLICY, useExisting: PhoneVerificationPolicyService },
    GetPublicSettingsUseCase,
    GetAdminSettingsUseCase,
    UpdateSettingUseCase,
  ],
  exports: [PHONE_VERIFICATION_POLICY],
})
export class SettingsModule {}
