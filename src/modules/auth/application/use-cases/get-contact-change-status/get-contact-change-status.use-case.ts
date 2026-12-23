import { Inject, Injectable } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import {
  OtpCallStatus,
  OTP_CHALLENGES,
  OtpChallenges,
} from '@shared/application/otp-challenges.interface';
import { ChangeTokenExpiredError } from '../../../domain/errors/change-token-expired.error';
import { maskEmail, maskPhone } from '@shared/domain/target-mask';
import {
  CHANGE_TOKEN_STORE,
  ChangeTokenStore,
  ContactChangeChannel,
  ContactChangeStatus,
  ContactVerificationMethod,
} from '../../../domain/ports/change-token-store.port';
import { GetContactChangeStatusCommand } from './get-contact-change-status.command';

/**
 * Состояние одного подтверждения:
 * - `code` — ждём ввод кода (поллинг бессмыслен: статус появится только на `verify`);
 * - `none` — второго подтверждения у этой смены нет;
 * - остальное — состояние звонкового челленджа от провайдера.
 */
export type ContactChallengeStatus = 'code' | 'none' | OtpCallStatus;

/** Ответ `GET /users/me/contact-change/:changeToken/status` (контракт v1.9, расширен v1.10). */
export interface ContactChangeStatusResult {
  channel: ContactChangeChannel;
  newMethod: ContactVerificationMethod;
  oldMethod: ContactVerificationMethod | null;
  requiresOldChallenge: boolean;
  newStatus: ContactChallengeStatus;
  oldStatus: ContactChallengeStatus;
  changeStatus: ContactChangeStatus;
  /** Шаг 1 мастера пройден: текущий контакт подтверждён. */
  oldVerified: boolean;
  /** Новый контакт уже подтверждён (для звонка — провайдером; для кода — `false`). */
  newVerified: boolean;
  /** Маскированные контакты: фронт показывает их в шагах, полные значения не уходят. */
  newTargetMasked: string;
  oldTargetMasked: string | null;
  /** Номера для звонка (если способ — `call`), чтобы мастер рисовал шаг без запоминания. */
  newCallTo: string | null;
  oldCallTo: string | null;
  /** Когда истекает смена (ISO), `null` — запись старая и поля нет. */
  expiresAt: string | null;
}

/**
 * Поллинг смены контакта (контракт v1.9, ADR-0026).
 *
 * Нужен там, где подтверждение идёт **звонком**: фронт не может «дождаться» вебхука
 * и спрашивает состояние, как в публичном звонковом флоу. Для кодового канала
 * возвращается `code` — подтверждение произойдёт только на `verify`.
 *
 * Чужой/просроченный токен неотличим от несуществующего (`422 ChangeTokenExpired`):
 * иначе по ответам можно было бы перебирать чужие смены.
 */
@Injectable()
export class GetContactChangeStatusUseCase implements UseCase<
  GetContactChangeStatusCommand,
  ContactChangeStatusResult
> {
  constructor(
    @Inject(CHANGE_TOKEN_STORE) private readonly changes: ChangeTokenStore,
    @Inject(OTP_CHALLENGES) private readonly challenges: OtpChallenges,
  ) {}

  async execute(cmd: GetContactChangeStatusCommand): Promise<ContactChangeStatusResult> {
    const record = await this.changes.find(cmd.changeToken);
    if (!record || record.keycloakId !== cmd.keycloakId) throw new ChangeTokenExpiredError();

    const newStatus = await this.methodStatus(
      record.newMethod,
      record.target,
      'change-contact-new',
    );
    const oldStatus = record.requiresOldChallenge
      ? await this.methodStatus(
          record.oldMethod ?? 'otp',
          record.oldTarget ?? '',
          'change-contact-old',
        )
      : 'none';

    return {
      channel: record.channel,
      newMethod: record.newMethod,
      oldMethod: record.oldMethod,
      requiresOldChallenge: record.requiresOldChallenge,
      newStatus,
      oldStatus,
      changeStatus: record.status,
      oldVerified: record.oldVerified === true,
      newVerified: newStatus === 'verified',
      newTargetMasked: this.mask(record.channel, record.target),
      oldTargetMasked:
        record.requiresOldChallenge && record.oldTarget
          ? this.mask(record.channel, record.oldTarget)
          : null,
      newCallTo: record.newCallTo ?? null,
      oldCallTo: record.oldCallTo ?? null,
      expiresAt: record.expiresAt ?? null,
    };
  }

  /** В ответ уходит только маска: полные контакты — PII. */
  private mask(channel: ContactChangeChannel, value: string): string {
    return channel === 'email' ? maskEmail(value) : maskPhone(value);
  }

  private async methodStatus(
    method: ContactVerificationMethod,
    target: string,
    purpose: 'change-contact-new' | 'change-contact-old',
  ): Promise<ContactChallengeStatus> {
    if (method !== 'call') return 'code';

    return this.challenges.pollCall({ target, purpose });
  }
}
