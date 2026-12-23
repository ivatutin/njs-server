import { CallVerificationPendingError } from '../../../src/shared/domain/errors/call-verification-pending.error';
import { OtpChallenges } from '../../../src/shared/application/otp-challenges.interface';
import { ConfirmOldContactCommand } from '../../../src/modules/auth/application/use-cases/confirm-old-contact/confirm-old-contact.command';
import { ConfirmOldContactUseCase } from '../../../src/modules/auth/application/use-cases/confirm-old-contact/confirm-old-contact.use-case';
import { ChangeTokenExpiredError } from '../../../src/modules/auth/domain/errors/change-token-expired.error';
import {
  ChangeTokenStore,
  ContactChangeRecord,
} from '../../../src/modules/auth/domain/ports/change-token-store.port';

const KC_ID = 'f5c78c0c-0d91-49e8-bd4e-d3c02295ddcf';

function record(overrides: Partial<ContactChangeRecord> = {}): ContactChangeRecord {
  return {
    keycloakId: KC_ID,
    channel: 'email',
    target: 'new@example.com',
    newMethod: 'otp',
    oldTarget: '+79990000106',
    oldMethod: 'call',
    oldVerified: false,
    requiresOldChallenge: true,
    newChallengeId: 'ch-new',
    oldChallengeId: 'ch-old',
    status: 'pending',
    ...overrides,
  };
}

/** Шаг 1 мастера смены контакта (ADR-0017 ред. 5, контракт v1.10). */
describe('ConfirmOldContactUseCase', () => {
  let changes: jest.Mocked<ChangeTokenStore>;
  let challenges: jest.Mocked<OtpChallenges>;
  let useCase: ConfirmOldContactUseCase;

  beforeEach(() => {
    changes = {
      create: jest.fn(),
      find: jest.fn().mockResolvedValue(record()),
      hasActive: jest.fn(),
      markApplied: jest.fn(),
      markOldVerified: jest.fn(),
      markFailed: jest.fn(),
      remove: jest.fn(),
      consumeUserQuota: jest.fn(),
    } as unknown as jest.Mocked<ChangeTokenStore>;
    challenges = {
      start: jest.fn(),
      verify: jest.fn(),
      startCall: jest.fn(),
      pollCall: jest.fn(),
      consumeCall: jest.fn(),
    } as unknown as jest.Mocked<OtpChallenges>;

    useCase = new ConfirmOldContactUseCase(changes, challenges);
  });

  it('звонок подтверждён — фиксирует шаг и закрывает челлендж', async () => {
    const result = await useCase.execute(new ConfirmOldContactCommand(KC_ID, 'tok'));

    expect(challenges.consumeCall).toHaveBeenCalledWith({
      target: '+79990000106',
      purpose: 'change-contact-old',
    });
    expect(changes.markOldVerified).toHaveBeenCalledWith('tok');
    expect(result).toEqual({ oldVerified: true, alreadyVerified: false });
  });

  it('звонка ещё не было — CallVerificationPending и шаг не фиксируется', async () => {
    challenges.consumeCall.mockRejectedValue(new CallVerificationPendingError(120));

    await expect(useCase.execute(new ConfirmOldContactCommand(KC_ID, 'tok'))).rejects.toThrow(
      CallVerificationPendingError,
    );
    expect(changes.markOldVerified).not.toHaveBeenCalled();
  });

  it('повторный вызов идемпотентен: alreadyVerified=true, челлендж не трогаем', async () => {
    changes.find.mockResolvedValue(record({ oldVerified: true }));

    const result = await useCase.execute(new ConfirmOldContactCommand(KC_ID, 'tok'));

    expect(result).toEqual({ oldVerified: true, alreadyVerified: true });
    expect(challenges.consumeCall).not.toHaveBeenCalled();
    expect(challenges.verify).not.toHaveBeenCalled();
  });

  it('текущий контакт по коду — проверяет oldCode у порта', async () => {
    changes.find.mockResolvedValue(record({ oldMethod: 'otp', oldTarget: 'old@example.com' }));

    await useCase.execute(new ConfirmOldContactCommand(KC_ID, 'tok', '654321'));

    expect(challenges.verify).toHaveBeenCalledWith({
      target: 'old@example.com',
      purpose: 'change-contact-old',
      code: '654321',
    });
    expect(changes.markOldVerified).toHaveBeenCalledWith('tok');
  });

  it('смена без второго подтверждения — шаг считается пройденным', async () => {
    changes.find.mockResolvedValue(
      record({ requiresOldChallenge: false, oldTarget: null, oldMethod: null }),
    );

    const result = await useCase.execute(new ConfirmOldContactCommand(KC_ID, 'tok'));

    expect(result).toEqual({ oldVerified: true, alreadyVerified: false });
    expect(challenges.consumeCall).not.toHaveBeenCalled();
    expect(changes.markOldVerified).not.toHaveBeenCalled();
  });

  it('чужой или истёкший changeToken — ChangeTokenExpired', async () => {
    changes.find.mockResolvedValueOnce(record({ keycloakId: 'other' }));
    await expect(useCase.execute(new ConfirmOldContactCommand(KC_ID, 'tok'))).rejects.toThrow(
      ChangeTokenExpiredError,
    );

    changes.find.mockResolvedValueOnce(record({ status: 'applied' }));
    await expect(useCase.execute(new ConfirmOldContactCommand(KC_ID, 'tok'))).rejects.toThrow(
      ChangeTokenExpiredError,
    );
  });
});
