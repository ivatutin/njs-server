import { Inject, Injectable } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import { OtpChallengeCore } from '../../services/otp-challenge-core';
import {
  OTP_CHALLENGE_STORE,
  OtpChallengeStore,
} from '../../../domain/ports/otp-challenge-store.port';
import { OTP_HASHER, OtpHasher } from '../../../domain/ports/otp-hasher.port';
import { OTP_RATE_LIMITER, OtpRateLimiter } from '../../../domain/ports/otp-rate-limiter.port';
import {
  VERIFICATION_TOKEN_ISSUER,
  VerificationTokenIssuer,
} from '../../../domain/ports/verification-token.port';
import { VerifyOtpCommand } from './verify-otp.command';

/** Ответ `POST /auth/otp/verify` (контракт v1.0). */
export interface OtpVerificationResult {
  challengeId: string;
  verified: true;
  verificationToken: string;
}

/**
 * Проверка OTP: неверный код увеличивает счётчик попыток (5 → лок,
 * `OtpTooManyAttempts`), успех инвалидирует челлендж и выдаёт
 * одноразовый `verificationToken`.
 */
@Injectable()
export class VerifyOtpUseCase implements UseCase<VerifyOtpCommand, OtpVerificationResult> {
  private readonly core: OtpChallengeCore;

  constructor(
    @Inject(OTP_CHALLENGE_STORE) store: OtpChallengeStore,
    @Inject(OTP_HASHER) hasher: OtpHasher,
    @Inject(VERIFICATION_TOKEN_ISSUER) private readonly tokens: VerificationTokenIssuer,
    @Inject(OTP_RATE_LIMITER) rateLimiter: OtpRateLimiter,
  ) {
    this.core = new OtpChallengeCore(store, hasher, rateLimiter);
  }

  async execute(cmd: VerifyOtpCommand): Promise<OtpVerificationResult> {
    const challenge = await this.core.findByIdOrExpired(cmd.challengeId);
    await this.core.verifyCode(challenge, cmd.code);

    const verificationToken = await this.tokens.issue({
      target: challenge.target,
      purpose: challenge.purpose,
    });

    return { challengeId: challenge.id, verified: true, verificationToken };
  }
}
