import { OtpChallenges } from '../../../src/shared/application/otp-challenges.interface';
import { GetContactChangeStatusCommand } from '../../../src/modules/auth/application/use-cases/get-contact-change-status/get-contact-change-status.command';
import { GetContactChangeStatusUseCase } from '../../../src/modules/auth/application/use-cases/get-contact-change-status/get-contact-change-status.use-case';
import { ChangeTokenExpiredError } from '../../../src/modules/auth/domain/errors/change-token-expired.error';
import {
  ChangeTokenStore,
  ContactChangeRecord,
} from '../../../src/modules/auth/domain/ports/change-token-store.port';

const KC_ID = 'f5c78c0c-0d91-49e8-bd4e-d3c02295ddcf';

function record(overrides: Partial<ContactChangeRecord> = {}): ContactChangeRecord {
  return {
    keycloakId: KC_ID,
    channel: 'phone',
    target: '+79990000122',
    newMethod: 'call',
    oldTarget: '+79990000106',
    oldMethod: 'otp',
    oldVerified: true,
    newCallTo: '+7 (800) 500-8275',
    oldCallTo: null,
    expiresAt: '2026-10-27T10:10:00.000Z',
    requiresOldChallenge: true,
    newChallengeId: 'ch-new',
    oldChallengeId: 'ch-old',
    status: 'pending',
    ...overrides,
  };
}

/** Поллинг смены контакта (контракт v1.9/v1.10). */
describe('GetContactChangeStatusUseCase', () => {
  let changes: jest.Mocked<ChangeTokenStore>;
  let challenges: jest.Mocked<OtpChallenges>;
  let useCase: GetContactChangeStatusUseCase;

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
      pollCall: jest.fn().mockResolvedValue('pending'),
      consumeCall: jest.fn(),
    } as unknown as jest.Mocked<OtpChallenges>;

    useCase = new GetContactChangeStatusUseCase(changes, challenges);
  });

  it('звонковый канал: поллит провайдера и отдаёт маскированный новый контакт', async () => {
    challenges.pollCall.mockResolvedValue('verified');

    const result = await useCase.execute(new GetContactChangeStatusCommand(KC_ID, 'tok'));

    expect(challenges.pollCall).toHaveBeenCalledWith({
      target: '+79990000122',
      purpose: 'change-contact-new',
    });
    expect(result).toMatchObject({
      channel: 'phone',
      newMethod: 'call',
      oldMethod: 'otp',
      oldVerified: true,
      newStatus: 'verified',
      newVerified: true,
      newTargetMasked: '+7 (***) ***-01-22',
      oldStatus: 'code',
      oldCallTo: null,
      newCallTo: '+7 (800) 500-8275',
      expiresAt: '2026-10-27T10:10:00.000Z',
    });
  });

  it('без второго подтверждения oldStatus = none', async () => {
    changes.find.mockResolvedValue(
      record({ requiresOldChallenge: false, oldTarget: null, oldMethod: null }),
    );

    const result = await useCase.execute(new GetContactChangeStatusCommand(KC_ID, 'tok'));

    expect(result.oldStatus).toBe('none');
    expect(result.oldTargetMasked).toBeNull();
    expect(challenges.pollCall).toHaveBeenCalledTimes(1);
  });

  it('чужой или истёкший токен — ChangeTokenExpired', async () => {
    changes.find.mockResolvedValueOnce(record({ keycloakId: 'other' }));
    await expect(
      useCase.execute(new GetContactChangeStatusCommand(KC_ID, 'tok')),
    ).rejects.toThrow(ChangeTokenExpiredError);

    changes.find.mockResolvedValueOnce(null);
    await expect(
      useCase.execute(new GetContactChangeStatusCommand(KC_ID, 'tok')),
    ).rejects.toThrow(ChangeTokenExpiredError);
  });
});
