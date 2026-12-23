import { ServiceUnavailableException } from '@nestjs/common';
import { resolvePhoneVerification } from '../../../src/modules/settings/domain/phone-verification';
import { PhoneVerificationPolicyService } from '../../../src/modules/settings/application/services/phone-verification-policy.service';
import {
  AppSettingsRecord,
  AppSettingsRepository,
} from '../../../src/modules/settings/domain/ports/app-settings.repository.port';
import { DeliveryAvailabilityPort } from '../../../src/modules/settings/domain/ports/delivery-availability.port';
import { PhoneAuthDisabledError } from '../../../src/shared/domain/errors/phone-auth-disabled.error';
import { VerificationChannelDisabledError } from '../../../src/shared/domain/errors/verification-channel-disabled.error';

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

function availabilityValues(
  overrides: Partial<{ sms: boolean; call: boolean }> = {},
): { sms: boolean; call: boolean } {
  return { sms: true, call: true, ...overrides };
}

function availability(
  overrides: Partial<{ sms: boolean; call: boolean }> = {},
): DeliveryAvailabilityPort {
  return { channels: () => availabilityValues(overrides) };
}

function repository(row: AppSettingsRecord | null = record()): jest.Mocked<AppSettingsRepository> {
  return {
    get: jest.fn().mockResolvedValue(row),
    list: jest.fn().mockResolvedValue(row ? [row] : []),
    update: jest.fn(),
  } as unknown as jest.Mocked<AppSettingsRepository>;
}

/**
 * Таблица истинности телефонных каналов (ADR-0026). Четыре состояния флагов — весь
 * контракт поведения: на них опираются UI, гейты use-case и приёмка.
 */
describe('resolvePhoneVerification (ADR-0026)', () => {
  const both = availabilityValues();

  it('оба канала включены: доступны оба, по умолчанию звонок', () => {
    const resolved = resolvePhoneVerification({ sms: true, call: true }, both);

    expect(resolved.effective).toEqual({ sms: true, call: true });
    expect(resolved.auth).toBe(true);
    expect(resolved.defaultMethod).toBe('call');
    expect(resolved.reasons).toEqual([]);
  });

  it('только звонок: доступен звонок, кода нет', () => {
    const resolved = resolvePhoneVerification({ sms: false, call: true }, both);

    expect(resolved.effective).toEqual({ sms: false, call: true });
    expect(resolved.auth).toBe(true);
    expect(resolved.defaultMethod).toBe('call');
  });

  it('только SMS: доступен код, звонка нет', () => {
    const resolved = resolvePhoneVerification({ sms: true, call: false }, both);

    expect(resolved.effective).toEqual({ sms: true, call: false });
    expect(resolved.auth).toBe(true);
    expect(resolved.defaultMethod).toBe('otp');
  });

  it('оба выключены: телефонная авторизация недоступна целиком', () => {
    const resolved = resolvePhoneVerification({ sms: false, call: false }, both);

    expect(resolved.auth).toBe(false);
    expect(resolved.defaultMethod).toBeNull();
  });

  it('включённая настройка без провайдера не делает канал рабочим', () => {
    const resolved = resolvePhoneVerification(
      { sms: true, call: false },
      availabilityValues({ sms: false }),
    );

    expect(resolved.requested).toEqual({ sms: true, call: false });
    expect(resolved.effective).toEqual({ sms: false, call: false });
    expect(resolved.auth).toBe(false);
    expect(resolved.reasons).toEqual(['sms_provider_not_configured']);
  });
});

describe('PhoneVerificationPolicyService (shared-порт, ADR-0026)', () => {
  it('читает раздел phone и отдаёт effective-состояние', async () => {
    const policy = new PhoneVerificationPolicyService(
      repository(record({ value: { sms: false, call: true } })),
      availability(),
    );

    await expect(policy.state()).resolves.toEqual({
      requested: { sms: false, call: true },
      effective: { sms: false, call: true },
      reasons: [],
    });
    await expect(policy.defaultMethod()).resolves.toBe('call');
    await expect(policy.isPhoneAuthEnabled()).resolves.toBe(true);
  });

  it('строки в БД нет — действуют дефолты реестра (звонок вкл, SMS выкл)', async () => {
    const policy = new PhoneVerificationPolicyService(repository(null), availability());

    await expect(policy.state()).resolves.toEqual({
      requested: { sms: false, call: true },
      effective: { sms: false, call: true },
      reasons: [],
    });
  });

  it('повреждённое значение откатывается к безопасным дефолтам (fail-closed по кодам)', async () => {
    const policy = new PhoneVerificationPolicyService(
      repository(record({ value: { sms: 'yes' } })),
      availability({ call: false }),
    );

    await expect(policy.isPhoneAuthEnabled()).resolves.toBe(false);
    await expect(policy.assertPhoneAuthEnabled()).rejects.toThrow(PhoneAuthDisabledError);
  });

  it('assertChannel различает «выключено админом» и «нет провайдера»', async () => {
    const policy = new PhoneVerificationPolicyService(
      repository(record({ value: { sms: true, call: false } })),
      availability({ sms: false }),
    );

    await expect(policy.assertChannel('otp')).rejects.toMatchObject({
      details: { channel: 'sms', reason: 'provider_not_configured' },
    });
    await expect(policy.assertChannel('call')).rejects.toMatchObject({
      details: { channel: 'call', reason: 'channel_disabled' },
    });
    await expect(policy.assertChannel('otp')).rejects.toThrow(VerificationChannelDisabledError);
  });

  it('сбой чтения настроек не маскируется под «выключено»', async () => {
    const repo = repository();
    repo.get.mockRejectedValue(new ServiceUnavailableException('db down'));
    const policy = new PhoneVerificationPolicyService(repo, availability());

    await expect(policy.state()).rejects.toThrow(ServiceUnavailableException);
  });
});
