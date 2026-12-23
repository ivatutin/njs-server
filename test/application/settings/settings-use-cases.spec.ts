import { GetPublicSettingsUseCase } from '../../../src/modules/settings/application/use-cases/get-public-settings/get-public-settings.use-case';
import { GetAdminSettingsUseCase } from '../../../src/modules/settings/application/use-cases/get-admin-settings/get-admin-settings.use-case';
import { PhoneVerificationPolicyService } from '../../../src/modules/settings/application/services/phone-verification-policy.service';
import {
  AppSettingsRecord,
  AppSettingsRepository,
} from '../../../src/modules/settings/domain/ports/app-settings.repository.port';
import { DeliveryAvailabilityPort } from '../../../src/modules/settings/domain/ports/delivery-availability.port';

function record(overrides: Partial<AppSettingsRecord> = {}): AppSettingsRecord {
  return {
    scope: 'phone',
    value: { sms: false, call: true },
    version: 3,
    updatedAt: new Date('2026-10-27T10:00:00.000Z'),
    updatedBy: 'admin-1',
    ...overrides,
  };
}

function policy(
  row: AppSettingsRecord | null = record(),
  availabilityOverrides: Partial<{ sms: boolean; call: boolean }> = {},
): PhoneVerificationPolicyService {
  const repository = {
    get: jest.fn().mockResolvedValue(row),
    list: jest.fn().mockResolvedValue(row ? [row] : []),
    update: jest.fn(),
  } as unknown as jest.Mocked<AppSettingsRepository>;
  const availability = {
    channels: () => ({ sms: true, call: true, ...availabilityOverrides }),
  } as unknown as DeliveryAvailabilityPort;
  return new PhoneVerificationPolicyService(repository, availability);
}

describe('GetPublicSettingsUseCase (контракт v1.9)', () => {
  it('отдаёт effective-значения: звонок вкл, SMS выкл', async () => {
    const useCase = new GetPublicSettingsUseCase(policy());

    await expect(useCase.execute()).resolves.toEqual({
      phone: { sms: false, call: true, auth: true, default: 'call' },
    });
  });

  it('строка в БД есть, но провайдера звонка нет — effective понижается', async () => {
    const useCase = new GetPublicSettingsUseCase(policy(record(), { call: false }));

    await expect(useCase.execute()).resolves.toEqual({
      phone: { sms: false, call: false, auth: false, default: null },
    });
  });
});

describe('GetAdminSettingsUseCase (контракт v1.9)', () => {
  it('отдаёт requested/effective/reasons и version для PATCH', async () => {
    const useCase = new GetAdminSettingsUseCase(policy(record()));

    await expect(useCase.execute()).resolves.toEqual({
      phone: {
        requested: { sms: false, call: true },
        effective: { sms: false, call: true },
        reasons: [],
        version: 3,
        updatedAt: '2026-10-27T10:00:00.000Z',
        updatedBy: 'admin-1',
        default: 'call',
      },
    });
  });

  it('строки нет — дефолты реестра и version 0 (создание через PATCH)', async () => {
    const useCase = new GetAdminSettingsUseCase(policy(null));

    await expect(useCase.execute()).resolves.toEqual({
      phone: {
        requested: { sms: false, call: true },
        effective: { sms: false, call: true },
        reasons: [],
        version: 0,
        updatedAt: null,
        updatedBy: null,
        default: 'call',
      },
    });
  });
});
