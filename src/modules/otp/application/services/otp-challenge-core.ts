import { randomUUID } from 'node:crypto';
import { OtpChallenge } from '../../domain/entities/otp-challenge.entity';
import { OtpExpiredError } from '../../domain/errors/otp-expired.error';
import { OtpInvalidError } from '../../domain/errors/otp-invalid.error';
import { OtpRateLimitedError } from '../../domain/errors/otp-rate-limited.error';
import { generateOtpCode } from '../../domain/otp-code';
import { OtpChannel, OtpPurpose } from '../../domain/otp-policy';
import { OtpChallengeStore } from '../../domain/ports/otp-challenge-store.port';
import { OtpHasher } from '../../domain/ports/otp-hasher.port';
import { OtpRateLimiter } from '../../domain/ports/otp-rate-limiter.port';

/**
 * Общее ядро OTP start/verify (15.12.2026): им пользуются и публичные use case
 * (`SendOtpUseCase`/`VerifyOtpUseCase`), и `OtpChallengesAdapter` для внутренних
 * сценариев смены контакта. Поведение/лимиты/ошибки/Redis-ключи не меняются —
 * вынесены только одинаковые шаги (rate-limit, генерация+хеш+save, проверка кода,
 * failed attempt, удаление челленджа, сброс квоты).
 */
export class OtpChallengeCore {
  constructor(
    private readonly store: OtpChallengeStore,
    private readonly hasher: OtpHasher,
    private readonly rateLimiter: OtpRateLimiter,
  ) {}

  /** Rate-limit per-target + per-IP; отказ → `OtpRateLimited` с `retryAfterSeconds`. */
  async consumeLimit(target: string, ip: string | null | undefined): Promise<void> {
    const decision = await this.rateLimiter.consume({ target, ip });
    if (!decision.allowed) throw new OtpRateLimitedError(decision.retryAfterSeconds);
  }

  /**
   * Генерация кода, хеширование, создание и сохранение челленджа.
   * `ttlSeconds` передают только двухшаговые сценарии смены контакта.
   */
  async createChallenge(params: {
    channel: OtpChannel;
    target: string;
    purpose: OtpPurpose;
    ttlSeconds?: number;
  }): Promise<{ challenge: OtpChallenge; code: string }> {
    const code = generateOtpCode();
    const challenge = OtpChallenge.create({
      id: randomUUID(),
      channel: params.channel,
      target: params.target,
      purpose: params.purpose,
      codeHash: await this.hasher.hash(code),
      ...(params.ttlSeconds !== undefined ? { ttlSeconds: params.ttlSeconds } : {}),
    });
    await this.store.save(challenge);
    return { challenge, code };
  }

  /** Проверка кода по уже найденному челленджу: уничтожение при успехе, сброс квоты. */
  async verifyCode(challenge: OtpChallenge, code: string): Promise<void> {
    // Звонковый челлендж кодом не проверяется (ADR-0014): для него нет хеша.
    if (challenge.method !== 'otp' || challenge.codeHash === null) {
      throw new OtpInvalidError();
    }

    challenge.ensureUsable();

    const matches = await this.hasher.verify(challenge.codeHash, code);
    if (!matches) {
      try {
        challenge.registerFailedAttempt();
      } finally {
        // счётчик попыток сохраняем в любом случае, включая переход в лок
        await this.store.save(challenge);
      }
      throw new OtpInvalidError();
    }

    await this.store.deleteById(challenge.id);

    // Владение контактом доказано → часовая квота отправок сбрасывается
    // (ADR-0011, поправка 27.10.2026).
    await this.rateLimiter.reset(challenge.target);
  }

  /** Поиск челленджа по id: нет — `OtpExpired` (как в публичном verify). */
  async findByIdOrExpired(challengeId: string): Promise<OtpChallenge> {
    const challenge = await this.store.findById(challengeId);
    if (!challenge) throw new OtpExpiredError();
    return challenge;
  }

  /** Поиск активного челленджа по `(target, purpose)`: нет — `OtpExpired`. */
  async findActiveOrExpired(target: string, purpose: OtpPurpose): Promise<OtpChallenge> {
    const activeId = await this.store.findActiveId(target, purpose);
    if (!activeId) throw new OtpExpiredError();
    const challenge = await this.store.findById(activeId);
    if (!challenge) throw new OtpExpiredError();
    return challenge;
  }
}
