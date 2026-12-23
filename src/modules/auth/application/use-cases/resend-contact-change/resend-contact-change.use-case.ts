import { Inject, Injectable } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import { OTP_CHALLENGES, OtpChallenges } from '@shared/application/otp-challenges.interface';
import { ChangeTokenExpiredError } from '../../../domain/errors/change-token-expired.error';
import {
  CHANGE_TOKEN_STORE,
  ChangeTokenStore,
  ContactVerificationMethod,
} from '../../../domain/ports/change-token-store.port';
import { ResendContactChangeCommand } from './resend-contact-change.command';

export interface ResendContactChangeResult {
  newChallengeId: string;
  newMethod: ContactVerificationMethod;
  /** Номер для звонка, если способ — `call`. */
  newCallTo: string | null;
  expiresAt: string;
}

/**
 * Перевыпуск подтверждения **нового** контакта (контракт v1.10): шаг 2 мастера.
 *
 * Зачем: код на email живёт ограниченное время, а сценарий включает шаг с подтверждением
 * текущего контакта (часто звонком). Без этого эндпоинта единственным путём было
 * «Отменить» и проходить reauth заново. Старый контакт не трогаем — шаг 1 уже пройден.
 */
@Injectable()
export class ResendContactChangeUseCase implements UseCase<
  ResendContactChangeCommand,
  ResendContactChangeResult
> {
  constructor(
    @Inject(CHANGE_TOKEN_STORE) private readonly changes: ChangeTokenStore,
    @Inject(OTP_CHALLENGES) private readonly challenges: OtpChallenges,
  ) {}

  async execute(cmd: ResendContactChangeCommand): Promise<ResendContactChangeResult> {
    const record = await this.changes.find(cmd.changeToken);
    if (!record || record.keycloakId !== cmd.keycloakId) throw new ChangeTokenExpiredError();
    if (record.status !== 'pending') throw new ChangeTokenExpiredError();

    if (record.newMethod === 'call') {
      const started = await this.challenges.startCall({
        target: record.target,
        purpose: 'change-contact-new',
        ip: cmd.ip ?? null,
      });
      return {
        newChallengeId: started.challengeId,
        newMethod: 'call',
        newCallTo: started.callTo,
        expiresAt: started.expiresAt,
      };
    }

    const started = await this.challenges.start({
      channel: record.channel,
      target: record.target,
      purpose: 'change-contact-new',
      ip: cmd.ip ?? null,
    });

    return {
      newChallengeId: started.challengeId,
      newMethod: 'otp',
      newCallTo: null,
      expiresAt: started.expiresAt,
    };
  }
}
