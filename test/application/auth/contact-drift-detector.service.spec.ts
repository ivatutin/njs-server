import { ConfigService } from '@nestjs/config';
import { ContactDriftDetectorService } from '../../../src/modules/auth/application/services/contact-drift-detector.service';
import {
  IdentityAdminPort,
  IdentityAdminUser,
} from '../../../src/modules/auth/domain/ports/identity-admin.port';
import {
  UserContacts,
  UserContactsSnapshot,
} from '../../../src/shared/application/user-contacts.interface';

const KC_ID = 'f5c78c0c-0d91-49e8-bd4e-d3c02295ddcf';

function shadow(overrides: Partial<UserContactsSnapshot> = {}): UserContactsSnapshot {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    keycloakId: KC_ID,
    email: 'user@example.com',
    phone: '+79990000124',
    emailVerifiedAt: '2026-01-01T00:00:00.000Z',
    phoneVerifiedAt: '2026-01-01T00:00:00.000Z',
    firstName: null,
    lastName: null,
    roles: [],
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function identity(overrides: Partial<IdentityAdminUser> = {}): IdentityAdminUser {
  return {
    keycloakId: KC_ID,
    username: 'usr_0123456789abcdef',
    phone: '+79990000124',
    phoneVerified: true,
    email: 'user@example.com',
    emailVerified: true,
    firstName: 'Путь',
    lastName: 'Би',
    ...overrides,
  };
}

function build(config: Record<string, unknown> = {}): {
  detector: ContactDriftDetectorService;
  contacts: jest.Mocked<UserContacts>;
  identityAdmin: jest.Mocked<IdentityAdminPort>;
} {
  // Сервис читает именованный конфиг `contactDrift.*` (15.12.2026); входные env-ключи
  // тестов сохраняем прежними и переводим здесь.
  const values: Record<string, unknown> = {
    'contactDrift.enabled': String(config.CONTACT_DRIFT_DETECTOR_ENABLED ?? 'true') !== 'false',
    'contactDrift.healEnabled': String(config.CONTACT_DRIFT_HEAL_ENABLED ?? 'true') !== 'false',
    'contactDrift.intervalSeconds': Number(
      config.CONTACT_DRIFT_DETECTOR_INTERVAL_SECONDS ?? '1800',
    ),
  };

  const contacts = {
    normalize: jest.fn(),
    find: jest.fn(),
    listForReconciliation: jest.fn().mockResolvedValue([shadow()]),
    isContactTaken: jest.fn(),
    markVerified: jest.fn().mockResolvedValue(null),
    applyVerifiedChange: jest.fn(),
    rollback: jest.fn(),
  } as unknown as jest.Mocked<UserContacts>;

  const identityAdmin = {
    findById: jest.fn().mockResolvedValue(identity()),
    updateContacts: jest.fn(),
  } as unknown as jest.Mocked<IdentityAdminPort>;

  const configService = { get: (key: string) => values[key] } as unknown as ConfigService;

  return {
    detector: new ContactDriftDetectorService(contacts, identityAdmin, configService),
    contacts,
    identityAdmin,
  };
}

describe('ContactDriftDetectorService (ADR-0017 §3)', () => {
  it('согласованные системы: ничего не пишем', async () => {
    const { detector, identityAdmin } = build();

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 0, healed: 0, failed: 0 });
    expect(identityAdmin.updateContacts).not.toHaveBeenCalled();
  });

  it('Keycloak отстал от shadow по телефону: пишем только разошедшийся канал', async () => {
    const { detector, identityAdmin } = build();
    identityAdmin.findById.mockResolvedValue(identity({ phone: null, phoneVerified: false }));

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 1, failed: 0 });
    // Email совпал и подтверждён с обеих сторон — его не передаём: `PUT /users/{id}` — полная замена,
    // остальное адаптер переносит сам (read-modify-write).
    expect(identityAdmin.updateContacts).toHaveBeenCalledWith({
      keycloakId: KC_ID,
      phone: '+79990000124',
      phoneVerified: true,
    });
  });

  it('в Keycloak лишний телефон, которого нет в shadow: чистим атрибуты', async () => {
    const { detector, contacts, identityAdmin } = build();
    contacts.listForReconciliation.mockResolvedValue([
      shadow({ phone: null, phoneVerifiedAt: null }),
    ]);

    const summary = await detector.scanOnce();

    expect(summary.drifted).toBe(1);
    expect(identityAdmin.updateContacts).toHaveBeenCalledWith({
      keycloakId: KC_ID,
      phone: null,
      phoneVerified: false,
    });
  });

  it('Keycloak отстал по флагу подтверждения письма: дочиняем флаг в Keycloak', async () => {
    const { detector, identityAdmin, contacts } = build();
    identityAdmin.findById.mockResolvedValue(identity({ emailVerified: false }));

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 1, failed: 0 });
    expect(identityAdmin.updateContacts).toHaveBeenCalledWith({
      keycloakId: KC_ID,
      emailVerified: true,
    });
    expect(contacts.markVerified).not.toHaveBeenCalled();
  });

  // --- ред. 4 (ADR-0017 §3a): флаги монотонны, «true побеждает» ---

  it('Keycloak впереди по emailVerified (событие потерялось): дочиняем shadow, Keycloak не трогаем', async () => {
    const { detector, identityAdmin, contacts } = build();
    contacts.listForReconciliation.mockResolvedValue([shadow({ emailVerifiedAt: null })]);
    contacts.markVerified.mockResolvedValue(shadow());

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 1, failed: 0 });
    expect(contacts.markVerified).toHaveBeenCalledWith({ keycloakId: KC_ID, channel: 'email' });
    // Флаг уже стоит в Keycloak: писать туда нечего — иначе откатили бы честную верификацию.
    expect(identityAdmin.updateContacts).not.toHaveBeenCalled();
  });

  it('Keycloak впереди по phoneVerified: дочиняем shadow по каналу phone', async () => {
    const { detector, identityAdmin, contacts } = build();
    contacts.listForReconciliation.mockResolvedValue([shadow({ phoneVerifiedAt: null })]);
    contacts.markVerified.mockResolvedValue(shadow());

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 1, failed: 0 });
    expect(contacts.markVerified).toHaveBeenCalledWith({ keycloakId: KC_ID, channel: 'phone' });
    expect(identityAdmin.updateContacts).not.toHaveBeenCalled();
  });

  it('значение разошлось: пишем значение + флаг из shadow, флаг в shadow не дочиняем', async () => {
    const { detector, identityAdmin, contacts } = build();
    // Прежний контакт подтверждён в Keycloak, а в shadow уже новый и неподтверждённый (смена контакта).
    identityAdmin.findById.mockResolvedValue(identity({ email: 'old@example.com' }));
    contacts.listForReconciliation.mockResolvedValue([shadow({ emailVerifiedAt: null })]);

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 1, failed: 0 });
    expect(identityAdmin.updateContacts).toHaveBeenCalledWith({
      keycloakId: KC_ID,
      email: 'user@example.com',
      emailVerified: false,
    });
    // Флаг в Keycloak относится к прежнему значению — переносить его в shadow нельзя.
    expect(contacts.markVerified).not.toHaveBeenCalled();
  });

  it('флаг дочинен параллельно (markVerified → null): проход не считает пользователя вылеченным', async () => {
    const { detector, identityAdmin, contacts } = build();
    contacts.listForReconciliation.mockResolvedValue([shadow({ emailVerifiedAt: null })]);

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 0, failed: 0 });
    expect(identityAdmin.updateContacts).not.toHaveBeenCalled();
  });

  it('ошибка дочинки флага не роняет проход: считаем failed', async () => {
    const { detector, contacts } = build();
    contacts.listForReconciliation.mockResolvedValue([shadow({ emailVerifiedAt: null })]);
    contacts.markVerified.mockRejectedValue(new Error('db down'));

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 0, failed: 1 });
  });

  it('report-only (heal выключен): сообщаем, но не пишем', async () => {
    const { detector, identityAdmin } = build({ CONTACT_DRIFT_HEAL_ENABLED: 'false' });
    identityAdmin.findById.mockResolvedValue(identity({ email: 'other@example.com' }));

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 0, failed: 0 });
    expect(identityAdmin.updateContacts).not.toHaveBeenCalled();
  });

  it('identity нет в Keycloak: считаем расхождением, но не лечим автоматически', async () => {
    const { detector, identityAdmin } = build();
    identityAdmin.findById.mockResolvedValue(null);

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 1, drifted: 1, healed: 0, failed: 0 });
    expect(identityAdmin.updateContacts).not.toHaveBeenCalled();
  });

  it('ошибка починки не роняет проход: пользователи обрабатываются дальше', async () => {
    const { detector, contacts, identityAdmin } = build();
    identityAdmin.findById.mockResolvedValue(identity({ email: 'other@example.com' }));
    identityAdmin.updateContacts.mockRejectedValue(new Error('kc down'));
    contacts.listForReconciliation.mockResolvedValue([shadow(), shadow({ id: 'other-id' })]);

    const summary = await detector.scanOnce();

    expect(summary).toEqual({ scanned: 2, drifted: 2, healed: 0, failed: 2 });
  });

  it('идёт по страницам keyset-курсором, пока страница полная', async () => {
    const { detector, contacts } = build();
    const fullPage = Array.from({ length: 100 }, (_, index) => shadow({ id: `id-${index}` }));
    contacts.listForReconciliation
      .mockResolvedValueOnce(fullPage)
      .mockResolvedValueOnce([shadow({ id: 'id-last' })]);

    const summary = await detector.scanOnce();

    expect(summary.scanned).toBe(101);
    expect(contacts.listForReconciliation).toHaveBeenNthCalledWith(1, {
      afterId: null,
      limit: 100,
    });
    expect(contacts.listForReconciliation).toHaveBeenNthCalledWith(2, {
      afterId: 'id-99',
      limit: 100,
    });
  });

  it('таймер: ставится при enabled, снимается при destroy, не ставится при enabled=false', () => {
    jest.useFakeTimers();
    const setSpy = jest.spyOn(global, 'setInterval');
    const clearSpy = jest.spyOn(global, 'clearInterval');

    const on = build().detector;
    on.onModuleInit();
    expect(setSpy).toHaveBeenCalledTimes(1);

    on.onModuleDestroy();
    expect(clearSpy).toHaveBeenCalledTimes(1);

    const off = build({ CONTACT_DRIFT_DETECTOR_ENABLED: 'false' }).detector;
    off.onModuleInit();
    expect(setSpy).toHaveBeenCalledTimes(1);

    setSpy.mockRestore();
    clearSpy.mockRestore();
    jest.useRealTimers();
  });
});
