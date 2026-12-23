import { ServiceUnavailableError } from '../../../src/shared/domain/errors/service-unavailable.error';
import { OtpChallengesAdapter } from '../../../src/modules/otp/application/services/otp-challenges.adapter';
import { PhoneCallRefresher } from '../../../src/modules/otp/application/services/phone-call-refresher.service';
import { OtpChallenge } from '../../../src/modules/otp/domain/entities/otp-challenge.entity';
import { OtpExpiredError } from '../../../src/modules/otp/domain/errors/otp-expired.error';
import { OtpInvalidError } from '../../../src/modules/otp/domain/errors/otp-invalid.error';
import { OtpRateLimitedError } from '../../../src/modules/otp/domain/errors/otp-rate-limited.error';
import { CallVerificationPendingError } from '../../../src/shared/domain/errors/call-verification-pending.error';
import { EmailSender } from '../../../src/modules/otp/domain/ports/email-sender.port';
import { OtpChallengeStore } from '../../../src/modules/otp/domain/ports/otp-challenge-store.port';
import { OtpHasher } from '../../../src/modules/otp/domain/ports/otp-hasher.port';
import { OtpRateLimiter } from '../../../src/modules/otp/domain/ports/otp-rate-limiter.port';
import { SmsSender } from '../../../src/modules/otp/domain/ports/sms-sender.port';
import { PhoneCallProvider } from '../../../src/modules/otp/domain/ports/phone-call-provider.port';
import { PhoneVerificationPolicy } from '../../../src/shared/application/phone-verification-policy.interface';
import { VerificationChannelDisabledError } from '../../../src/shared/domain/errors/verification-channel-disabled.error';
import { phonePolicyStub } from '../../support/phone-policy.stub';

const TARGET = 'new@example.com';
const PURPOSE = 'change-contact-new';

function activeChallenge(): OtpChallenge {
  return OtpChallenge.create({
    id: 'ch-1',
    channel: 'email',
    target: TARGET,
    purpose: PURPOSE,
    codeHash: 'hash-1',
  });
}

describe('OtpChallengesAdapter (shared-порт смены контакта, ADR-0017)', () => {
  let store: jest.Mocked<OtpChallengeStore>;
  let rateLimiter: jest.Mocked<OtpRateLimiter>;
  let hasher: jest.Mocked<OtpHasher>;
  let sms: jest.Mocked<SmsSender>;
  let email: jest.Mocked<EmailSender>;
  let calls: jest.Mocked<PhoneCallProvider>;
  let policy: jest.Mocked<PhoneVerificationPolicy>;
  let refresher: jest.Mocked<PhoneCallRefresher>;
  let adapter: OtpChallengesAdapter;

  beforeEach(() => {
    store = {
      save: jest.fn(),
      findById: jest.fn().mockResolvedValue(activeChallenge()),
      findActiveId: jest.fn().mockResolvedValue('ch-1'),
      deleteById: jest.fn(),
      findByProviderCheckId: jest.fn(),
      claimVerification: jest.fn(),
    } as unknown as jest.Mocked<OtpChallengeStore>;
    rateLimiter = {
      consume: jest.fn().mockResolvedValue({ allowed: true }),
      reset: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<OtpRateLimiter>;
    hasher = {
      hash: jest.fn().mockResolvedValue('hash-1'),
      verify: jest.fn().mockResolvedValue(true),
    } as unknown as jest.Mocked<OtpHasher>;
    sms = { send: jest.fn(), sendText: jest.fn() } as unknown as jest.Mocked<SmsSender>;
    email = {
      send: jest.fn().mockResolvedValue({ accepted: true }),
      sendMessage: jest.fn().mockResolvedValue({ accepted: true }),
    } as unknown as jest.Mocked<EmailSender>;
    calls = {
      start: jest.fn().mockResolvedValue({ providerCheckId: '201737-542', callTo: '+7 (800) 500-8275' }),
      status: jest.fn(),
    } as unknown as jest.Mocked<PhoneCallProvider>;
    policy = phonePolicyStub();
    refresher = {
      isTerminal: jest.fn(),
      refresh: jest.fn(),
      refreshStatus: jest.fn().mockResolvedValue('pending'),
    } as unknown as jest.Mocked<PhoneCallRefresher>;

    adapter = new OtpChallengesAdapter(store, rateLimiter, hasher, sms, email, calls, policy, refresher);
  });

  describe('ADR-0026: звонковый канал для смены контакта', () => {
    beforeEach(() => {
      calls = {
        start: jest.fn().mockResolvedValue({ providerCheckId: '201737-542', callTo: '+7 (800) 500-8275' }),
        status: jest.fn(),
      } as unknown as jest.Mocked<PhoneCallProvider>;
      policy = phonePolicyStub();
      refresher = {
        isTerminal: jest.fn(),
        refresh: jest.fn(),
        refreshStatus: jest.fn().mockResolvedValue('verified'),
      } as unknown as jest.Mocked<PhoneCallRefresher>;
      adapter = new OtpChallengesAdapter(
        store,
        rateLimiter,
        hasher,
        sms,
        email,
        calls,
        policy,
        refresher,
      );
    });

    it('startCall стартует звонковый челлендж и не выдаёт код', async () => {
      const started = await adapter.startCall({ target: '+79991234567', purpose: PURPOSE });

      expect(policy.assertChannel).toHaveBeenCalledWith('call');
      expect(started.callTo).toBe('+7 (800) 500-8275');
      expect(store.save.mock.calls[0][0].method).toBe('call');
      expect(store.save.mock.calls[0][0].codeHash).toBeNull();
      expect(sms.send).not.toHaveBeenCalled();
    });

    it('startCall отказывает, когда звонковый канал выключен настройкой', async () => {
      policy.assertChannel.mockRejectedValue(new VerificationChannelDisabledError('call'));

      await expect(adapter.startCall({ target: '+79991234567', purpose: PURPOSE })).rejects.toThrow(
        VerificationChannelDisabledError,
      );
      expect(calls.start).not.toHaveBeenCalled();
    });

    it('consumeCall закрывает челлендж только после подтверждённого звонка', async () => {
      const callChallenge = OtpChallenge.createCall({
        id: 'ch-call',
        channel: 'phone',
        target: '+79991234567',
        purpose: PURPOSE,
        providerCheckId: '201737-542',
        callTo: '+7 (800) 500-8275',
      });
      store.findById.mockResolvedValue(callChallenge);

      await adapter.consumeCall({ target: '+79991234567', purpose: PURPOSE });

      expect(refresher.refreshStatus).toHaveBeenCalledWith(callChallenge);
      expect(store.deleteById).toHaveBeenCalledWith('ch-call');
      // Владение номером доказано → квота отправок на контакт сбрасывается (ADR-0011).
      expect(rateLimiter.reset).toHaveBeenCalledWith('+79991234567');
    });

    it('consumeCall не даёт закрыть челлендж, пока звонка не было', async () => {
      const callChallenge = OtpChallenge.createCall({
        id: 'ch-call',
        channel: 'phone',
        target: '+79991234567',
        purpose: PURPOSE,
        providerCheckId: '201737-542',
        callTo: '+7 (800) 500-8275',
      });
      store.findById.mockResolvedValue(callChallenge);
      refresher.refreshStatus.mockResolvedValue('pending');

      // Контракт v1.10: «ещё не позвонили» — отдельный код с retryAfter, а не «OTP expired».
      const error = await adapter
        .consumeCall({ target: '+79991234567', purpose: PURPOSE })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(CallVerificationPendingError);
      expect((error as CallVerificationPendingError).code).toBe('CallVerificationPending');
      expect((error as CallVerificationPendingError).details).toMatchObject({
        retryAfter: expect.any(Number),
      });
      expect(store.deleteById).not.toHaveBeenCalled();
    });
  });

  it('стартует email-челлендж и передаёт письму свой messageId (= challengeId)', async () => {
    const started = await adapter.start({ channel: 'email', target: TARGET, purpose: PURPOSE });

    expect(store.save).toHaveBeenCalledTimes(1);
    expect(email.send).toHaveBeenCalledTimes(1);
    const sent = email.send.mock.calls[0][0];
    expect(sent).toMatchObject({ target: TARGET, purpose: PURPOSE });
    expect(sent.messageId).toBe(started.challengeId);
    expect(started.expiresAt).toBeTruthy();
  });

  it('если канал доставки недоступен — 503, челлендж удаляется, SMS/письма нет', async () => {
    email.send.mockResolvedValue({ accepted: false, reason: 'not-configured' });

    await expect(
      adapter.start({ channel: 'email', target: TARGET, purpose: PURPOSE }),
    ).rejects.toThrow(ServiceUnavailableError);

    expect(store.deleteById).toHaveBeenCalledTimes(1);
  });

  it('телефонный канал уходит в SMS', async () => {
    await adapter.start({ channel: 'phone', target: '+79990000122', purpose: 'change-contact-new' });

    expect(sms.send).toHaveBeenCalledTimes(1);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('лимит: OtpRateLimited и никакого челленджа', async () => {
    rateLimiter.consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 42 });

    await expect(
      adapter.start({ channel: 'email', target: TARGET, purpose: PURPOSE }),
    ).rejects.toThrow(OtpRateLimitedError);

    expect(store.save).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('verify ищет активный челлендж по паре (target, purpose)', async () => {
    store.findActiveId.mockResolvedValue(null);

    await expect(adapter.verify({ target: TARGET, purpose: PURPOSE, code: '000000' })).rejects.toThrow(
      OtpExpiredError,
    );
    expect(store.findActiveId).toHaveBeenCalledWith(TARGET, PURPOSE);
  });

  it('verify: неверный код — OtpInvalid и попытка сохранена', async () => {
    hasher.verify.mockResolvedValue(false);

    await expect(adapter.verify({ target: TARGET, purpose: PURPOSE, code: '111111' })).rejects.toThrow(
      OtpInvalidError,
    );
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(store.deleteById).not.toHaveBeenCalled();
  });

  it('verify: верный код гасит челлендж (одноразовость)', async () => {
    await adapter.verify({ target: TARGET, purpose: PURPOSE, code: '123456' });

    expect(store.deleteById).toHaveBeenCalledWith('ch-1');
    // Владение контактом доказано → квота отправок сбрасывается (ADR-0011).
    expect(rateLimiter.reset).toHaveBeenCalledWith(TARGET);
  });

  it('неизвестный purpose — ошибка вызова, а не пользовательская', async () => {
    await expect(
      adapter.start({ channel: 'email', target: TARGET, purpose: 'unknown-purpose' }),
    ).rejects.toThrow(/unknown purpose/);
    expect(store.save).not.toHaveBeenCalled();
  });
});
