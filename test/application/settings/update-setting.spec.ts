import { UpdateSettingCommand } from '../../../src/modules/settings/application/use-cases/update-setting/update-setting.command';
import { UpdateSettingUseCase } from '../../../src/modules/settings/application/use-cases/update-setting/update-setting.use-case';
import {
  AppSettingsRecord,
  AppSettingsRepository,
  UpdateAppSettingParams,
} from '../../../src/modules/settings/domain/ports/app-settings.repository.port';
import { DeliveryAvailabilityPort } from '../../../src/modules/settings/domain/ports/delivery-availability.port';
import { SettingConflictError } from '../../../src/shared/domain/errors/setting-conflict.error';
import { SettingInvalidError } from '../../../src/shared/domain/errors/setting-invalid.error';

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

function availability(
  overrides: Partial<{ sms: boolean; call: boolean }> = {},
): DeliveryAvailabilityPort {
  return { channels: () => ({ sms: true, call: true, ...overrides }) };
}

function repository(): jest.Mocked<AppSettingsRepository> {
  return {
    get: jest.fn().mockResolvedValue(record()),
    list: jest.fn().mockResolvedValue([record()]),
    update: jest.fn().mockImplementation(async (params: UpdateAppSettingParams) =>
      record({ value: params.value, version: params.expectedVersion + 1, updatedBy: params.actor }),
    ),
  } as unknown as jest.Mocked<AppSettingsRepository>;
}

/**
 * `PATCH /admin/settings/:scope` (контракт v1.9, ADR-0026): схема раздела →
 * инварианты («нельзя включить канал без провайдера») → атомарная запись с версией.
 */
describe('UpdateSettingUseCase', () => {
  function build(availabilityOverrides: Partial<{ sms: boolean; call: boolean }> = {}) {
    const repo = repository();
    const useCase = new UpdateSettingUseCase(repo, availability(availabilityOverrides));
    return { repo, useCase };
  }

  it('сохраняет корректный раздел и возвращает новую версию', async () => {
    const { repo, useCase } = build();

    const saved = await useCase.execute(
      new UpdateSettingCommand('phone', { sms: true, call: true }, 3, 'admin-1'),
    );

    expect(repo.update).toHaveBeenCalledWith({
      scope: 'phone',
      value: { sms: true, call: true },
      expectedVersion: 3,
      actor: 'admin-1',
    });
    expect(saved.version).toBe(4);
  });

  it('разрешает выключить оба канала (телефонная авторизация целиком off)', async () => {
    const { repo, useCase } = build();

    await useCase.execute(new UpdateSettingCommand('phone', { sms: false, call: false }, 3, null));

    expect(repo.update).toHaveBeenCalledWith(
      expect.objectContaining({ value: { sms: false, call: false } }),
    );
  });

  it('не даёт включить канал, для которого нет провайдера', async () => {
    const { repo, useCase } = build({ sms: false });

    await expect(
      useCase.execute(new UpdateSettingCommand('phone', { sms: true, call: true }, 3, null)),
    ).rejects.toMatchObject({ details: { reason: 'sms_provider_not_configured' } });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('отвергает неизвестный раздел и значение не по схеме', async () => {
    const { repo, useCase } = build();

    await expect(
      useCase.execute(new UpdateSettingCommand('billing', { any: true }, 0, null)),
    ).rejects.toMatchObject({ code: 'SettingInvalid', details: { reason: 'unknown_scope' } });

    await expect(
      useCase.execute(new UpdateSettingCommand('phone', { sms: 'yes', call: true }, 3, null)),
    ).rejects.toMatchObject({ details: { reason: 'schema_violation' } });

    // Лишний ключ внутри раздела — тоже нарушение схемы (strictObject).
    await expect(
      useCase.execute(
        new UpdateSettingCommand('phone', { sms: false, call: true, extra: 1 }, 3, null),
      ),
    ).rejects.toThrow(SettingInvalidError);

    expect(repo.update).not.toHaveBeenCalled();
  });

  it('пробрасывает конфликт версий (409 SettingConflict)', async () => {
    const { repo, useCase } = build();
    repo.update.mockRejectedValue(new SettingConflictError(7));

    await expect(
      useCase.execute(new UpdateSettingCommand('phone', { sms: false, call: true }, 3, null)),
    ).rejects.toMatchObject({ code: 'SettingConflict', details: { currentVersion: 7 } });
  });
});
