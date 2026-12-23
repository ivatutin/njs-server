import { OtpChallenges } from '../../../src/shared/application/otp-challenges.interface';
import { ResendContactChangeCommand } from '../../../src/modules/auth/application/use-cases/resend-contact-change/resend-contact-change.command';
import { ResendContactChangeUseCase } from '../../../src/modules/auth/application/use-cases/resend-contact-change/resend-contact-change.use-case';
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
    oldVerified: true,
    requiresOldChallenge: true,
    newChallengeId: 'ch-new',
    oldChallengeId: null,
    status: 'pending',
    ...overrides,
  };
}

/** Перевыпуск подтверждения нового контакта (контракт v1.10). */
describe('ResendContactChangeUseCase', () => {
  let changes: jest.Mocked<ChangeTokenStore>;
  let challenges: jest.Mocked<OtpChallenges>;
  let useCase: ResendContactChangeUseCase;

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
      start: jest
        .fn()
        .mockResolvedValue({ challengeId: 'ch-new-2', expiresAt: '2026-10-27T10:10:00.000Z' }),
      verify: jest.fn(),
      startCall: jest.fn().mockResolvedValue({
        challengeId: 'ch-call-2',
        expiresAt: '2026-10-27T10:05:00.000Z',
        callTo: '8 800 555-35-35',
      }),
      pollCall: jest.fn(),
      consumeCall: jest.fn(),
    } as unknown as jest.Mocked<OtpChallenges>;

    useCase = new ResendContactChangeUseCase(changes, challenges);
  });

  it('код на email перевыпускается тем же каналом и purpose', async () => {
    const result = await useCase.execute(new ResendContactChangeCommand(KC_ID, 'tok', '1.2.3.4'));

    expect(challenges.start).toHaveBeenCalledWith({
      channel: 'email',
      target: 'new@example.com',
      purpose: 'change-contact-new',
      ip: '1.2.3.4',
    });
    expect(result).toEqual({
      newChallengeId: 'ch-new-2',
      newMethod: 'otp',
      newCallTo: null,
      expiresAt: '2026-10-27T10:10:00.000Z',
    });
  });

  it('для звонкового способа перевыпускается звонок с тем же callTo', async () => {
    changes.find.mockResolvedValue(
      record({ channel: 'phone', target: '+79990000122', newMethod: 'call' }),
    );

    const result = await useCase.execute(new ResendContactChangeCommand(KC_ID, 'tok'));

    expect(challenges.startCall).toHaveBeenCalledWith({
      target: '+79990000122',
      purpose: 'change-contact-new',
      ip: null,
    });
    expect(result).toEqual({
      newChallengeId: 'ch-call-2',
      newMethod: 'call',
      newCallTo: '8 800 555-35-35',
      expiresAt: '2026-10-27T10:05:00.000Z',
    });
  });

  it('истёкшая или применённая смена — ChangeTokenExpired, ничего не отправляем', async () => {
    changes.find.mockResolvedValueOnce(record({ status: 'applied' }));
    await expect(useCase.execute(new ResendContactChangeCommand(KC_ID, 'tok'))).rejects.toThrow(
      ChangeTokenExpiredError,
    );

    changes.find.mockResolvedValueOnce(null);
    await expect(useCase.execute(new ResendContactChangeCommand(KC_ID, 'tok'))).rejects.toThrow(
      ChangeTokenExpiredError,
    );

    expect(challenges.start).not.toHaveBeenCalled();
    expect(challenges.startCall).not.toHaveBeenCalled();
  });
});
