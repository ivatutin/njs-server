import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  OtpCallChallengeStart,
  OtpCallStatus,
  OtpChallengeStart,
  OtpChallenges,
} from '@shared/application/otp-challenges.interface';
import {
  PHONE_VERIFICATION_POLICY,
  PhoneVerificationPolicy,
} from '@shared/application/phone-verification-policy.interface';
import { CallVerificationPendingError } from '@shared/domain/errors/call-verification-pending.error';
import { OtpChallenge } from '../../domain/entities/otp-challenge.entity';
import { OtpExpiredError } from '../../domain/errors/otp-expired.error';
import { OtpInvalidError } from '../../domain/errors/otp-invalid.error';
import { OtpRateLimitedError } from '../../domain/errors/otp-rate-limited.error';
import { generateOtpCode } from '../../domain/otp-code';
import {
  CONTACT_CHANGE_CHALLENGE_TTL_SECONDS,
  isOtpPurpose,
  OtpPurpose,
} from '../../domain/otp-policy';
import {
  OTP_CHALLENGE_STORE,
  OtpChallengeStore,
} from '../../domain/ports/otp-challenge-store.port';
import { EMAIL_SENDER, EmailSender } from '../../domain/ports/email-sender.port';
import { OTP_HASHER, OtpHasher } from '../../domain/ports/otp-hasher.port';
import { OTP_RATE_LIMITER, OtpRateLimiter } from '../../domain/ports/otp-rate-limiter.port';
import {
  PHONE_CALL_PROVIDER,
  PhoneCallProvider,
} from '../../domain/ports/phone-call-provider.port';
import { SMS_SENDER, SmsSender } from '../../domain/ports/sms-sender.port';
import { PhoneCallRefresher } from './phone-call-refresher.service';

/**
 * Реализация shared-порта `OTP_CHALLENGES` (ADR-0017 ред. 2): внутренние сценарии
 * (смена контакта) запускают челлендж и проверяют код сами, без `verificationToken`.
 *
 * Правила те же, что у публичного OTP-флоу: те же лимиты (per-target + per-IP), тот же
 * хеш кода, тот же счётчик попыток и TTL; отличается только результат — наружу отдаются
 * `challengeId`/`expiresAt`, а проверка идёт по паре `(target, purpose)`.
 */
@Injectable()
export class OtpChallengesAdapter implements OtpChallenges {
  constructor(
    @Inject(OTP_CHALLENGE_STORE) private readonly store: OtpChallengeStore,
    @Inject(OTP_RATE_LIMITER) private readonly rateLimiter: OtpRateLimiter,
    @Inject(OTP_HASHER) private readonly hasher: OtpHasher,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(PHONE_CALL_PROVIDER) private readonly calls: PhoneCallProvider,
    @Inject(PHONE_VERIFICATION_POLICY) private readonly policy: PhoneVerificationPolicy,
    private readonly refresher: PhoneCallRefresher,
  ) {}

  async start(params: {
    channel: 'email' | 'phone';
    target: string;
    purpose: string;
    ip?: string | null;
  }): Promise<OtpChallengeStart> {
    const purpose = this.assertPurpose(params.purpose);

    // ADR-0026: код по SMS — канал, который может быть выключен настройкой.
    // Email-канал сюда не попадает: у него свой провайдер и свой гейт (503 при отказе).
    if (params.channel === 'phone') await this.policy.assertChannel('otp');

    const decision = await this.rateLimiter.consume({
      target: params.target,
      ip: params.ip ?? null,
    });
    if (!decision.allowed) throw new OtpRateLimitedError(decision.retryAfterSeconds);

    const code = generateOtpCode();
    const challenge = OtpChallenge.create({
      id: randomUUID(),
      channel: params.channel,
      target: params.target,
      purpose,
      codeHash: await this.hasher.hash(code),
      // Смена контакта — двухшаговый сценарий (ADR-0017 ред. 5): коду на новый контакт
      // нужно дожить до второго шага, пока пользователь подтверждает текущий.
      ...(purpose.startsWith('change-contact')
        ? { ttlSeconds: CONTACT_CHANGE_CHALLENGE_TTL_SECONDS }
        : {}),
    });
    await this.store.save(challenge);

    if (params.channel === 'email') {
      const delivery = await this.email.send({
        target: params.target,
        code,
        purpose,
        messageId: challenge.id,
      });
      if (!delivery.accepted) {
        // Канал недоступен (нет ключа провайдера либо отказ после ретраев) → 503,
        // челлендж не оставляем: код, который никуда не ушёл, не должен жить.
        await this.store.deleteById(challenge.id);
        throw new ServiceUnavailableException('Email delivery is unavailable');
      }
    } else {
      await this.sms.send({ target: params.target, code, purpose });
    }

    return { challengeId: challenge.id, expiresAt: challenge.expiresAt.toISOString() };
  }

  async verify(params: { target: string; purpose: string; code: string }): Promise<void> {
    const purpose = this.assertPurpose(params.purpose);

    // Ищем активный челлендж по паре (target, purpose): перевыпуск кода на том же контакте
    // не должен ломать уже начатую операцию.
    const activeId = await this.store.findActiveId(params.target, purpose);
    if (!activeId) throw new OtpExpiredError();

    const challenge = await this.store.findById(activeId);
    if (!challenge) throw new OtpExpiredError();
    if (challenge.method !== 'otp' || challenge.codeHash === null) throw new OtpInvalidError();

    challenge.ensureUsable();

    const matches = await this.hasher.verify(challenge.codeHash, params.code);
    if (!matches) {
      try {
        challenge.registerFailedAttempt();
      } finally {
        // Счётчик попыток сохраняем всегда, включая переход в лок.
        await this.store.save(challenge);
      }
      throw new OtpInvalidError();
    }

    await this.store.deleteById(challenge.id);

    // Код подтверждён — квота отправок на контакт сбрасывается (ADR-0011, поправка 27.10.2026).
    await this.rateLimiter.reset(challenge.target);
  }

  /**
   * Звонковый челлендж для внутреннего сценария (ADR-0026). Повторяет публичный
   * `/auth/phone/call` по правилам (лимиты, вытеснение на `(target, purpose)`), но
   * не выдаёт `verificationToken` — проверка идёт через `consumeCall`.
   */
  async startCall(params: {
    target: string;
    purpose: string;
    ip?: string | null;
  }): Promise<OtpCallChallengeStart> {
    const purpose = this.assertPurpose(params.purpose);
    await this.policy.assertChannel('call');

    const decision = await this.rateLimiter.consume({
      target: params.target,
      ip: params.ip ?? null,
    });
    if (!decision.allowed) throw new OtpRateLimitedError(decision.retryAfterSeconds);

    const started = await this.calls.start({ phone: params.target, userIp: params.ip ?? null });
    if (!started || !started.callTo) {
      throw new ServiceUnavailableException('Phone verification provider is unavailable');
    }

    const challenge = OtpChallenge.createCall({
      id: randomUUID(),
      channel: 'phone',
      target: params.target,
      purpose,
      providerCheckId: started.providerCheckId,
      callTo: started.callTo,
    });
    await this.store.save(challenge);

    return {
      challengeId: challenge.id,
      expiresAt: challenge.expiresAt.toISOString(),
      callTo: started.callTo,
    };
  }

  async pollCall(params: { target: string; purpose: string }): Promise<OtpCallStatus> {
    const purpose = this.assertPurpose(params.purpose);
    const challenge = await this.activeCallChallenge(params.target, purpose);
    if (!challenge) return 'expired';

    if (challenge.providerStatus === 'verified') return 'verified';
    if (challenge.failureReason !== undefined) return 'failed';
    if (challenge.isExpired()) return 'expired';
    if (!challenge.shouldPollProvider()) return challenge.providerStatus ?? 'pending';

    return this.refresher.refreshStatus(challenge);
  }

  async consumeCall(params: { target: string; purpose: string }): Promise<void> {
    const purpose = this.assertPurpose(params.purpose);
    const challenge = await this.activeCallChallenge(params.target, purpose);
    if (!challenge) throw new OtpExpiredError();

    const status = await this.pollCall({ target: params.target, purpose });

    // Отдельный код для «ещё не позвонили» (контракт v1.10): раньше такой случай отдавал
    // `OtpExpired` с текстом про OTP-код, которого в звонковом сценарии нет.
    if (status === 'pending') {
      const secondsLeft = Math.max(
        1,
        Math.round((challenge.expiresAt.getTime() - Date.now()) / 1000),
      );
      throw new CallVerificationPendingError(secondsLeft);
    }
    if (status !== 'verified') throw new OtpExpiredError();

    // Одноразовость: подтверждённый звонок закрывает челлендж, повторная смена
    // контакта потребует нового звонка.
    await this.store.deleteById(challenge.id);

    // Владение номером доказано → квота отправок на контакт сбрасывается (ADR-0011).
    await this.rateLimiter.reset(challenge.target);
  }

  /** Активный челлендж пары `(target, purpose)`, только звонковый; иначе `null`. */
  private async activeCallChallenge(
    target: string,
    purpose: OtpPurpose,
  ): Promise<OtpChallenge | null> {
    const activeId = await this.store.findActiveId(target, purpose);
    if (!activeId) return null;

    const challenge = await this.store.findById(activeId);
    if (!challenge || challenge.method !== 'call') return null;
    return challenge;
  }

  /** Порт принимает только сценарии OTP-контекста — неизвестный purpose это ошибка вызова. */
  private assertPurpose(purpose: string): OtpPurpose {
    if (!isOtpPurpose(purpose)) {
      throw new Error(`OTP_CHALLENGES: unknown purpose "${purpose}"`);
    }
    return purpose;
  }
}
