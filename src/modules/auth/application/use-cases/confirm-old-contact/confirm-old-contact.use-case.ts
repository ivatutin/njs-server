import { Inject, Injectable, Logger } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import { OTP_CHALLENGES, OtpChallenges } from '@shared/application/otp-challenges.interface';
import { ChangeTokenExpiredError } from '../../../domain/errors/change-token-expired.error';
import {
  CHANGE_TOKEN_STORE,
  ChangeTokenStore,
  ContactChangeRecord,
  ContactVerificationMethod,
} from '../../../domain/ports/change-token-store.port';
import { ConfirmOldContactCommand } from './confirm-old-contact.command';

export interface ConfirmOldContactResult {
  oldVerified: true;
  /** `true`, если шаг уже был пройден раньше (повторный вызов идемпотентен). */
  alreadyVerified: boolean;
}

/**
 * Шаг 1 мастера смены контакта (ADR-0017 ред. 5, контракт v1.10): подтверждаем **текущий**
 * контакт и фиксируем это в записи смены.
 *
 * Зачем отдельный шаг: раньше `verify` требовал одновременно код нового контакта и
 * подтверждение старого, из-за чего код на email истекал, пока пользователь звонил,
 * а «ещё не позвонил» отдавалось как `OtpExpired` («challenge not found»). Теперь
 * шаги разведены, и статус звонка виден в `GET .../status`.
 *
 * Инвариант ADR-0017 §6 сохранён: без этого шага финальный `verify` отвечает
 * `422 OldContactNotVerified`.
 */
@Injectable()
export class ConfirmOldContactUseCase implements UseCase<
  ConfirmOldContactCommand,
  ConfirmOldContactResult
> {
  private readonly logger = new Logger(ConfirmOldContactUseCase.name);

  constructor(
    @Inject(CHANGE_TOKEN_STORE) private readonly changes: ChangeTokenStore,
    @Inject(OTP_CHALLENGES) private readonly challenges: OtpChallenges,
  ) {}

  async execute(cmd: ConfirmOldContactCommand): Promise<ConfirmOldContactResult> {
    const record = await this.changes.find(cmd.changeToken);
    if (!record || record.keycloakId !== cmd.keycloakId) throw new ChangeTokenExpiredError();

    // Смена уже применена/сломана — подтверждать нечего; тот же код, что у протухшего токена.
    if (record.status !== 'pending') throw new ChangeTokenExpiredError();

    // Смены без второго подтверждения (нет подтверждённых контактов) — шаг пустой.
    if (!record.requiresOldChallenge) {
      return { oldVerified: true, alreadyVerified: false };
    }

    if (record.oldVerified === true) {
      return { oldVerified: true, alreadyVerified: true };
    }

    await this.verifyOld(record, cmd.oldCode ?? null);
    await this.changes.markOldVerified(cmd.changeToken);

    this.logger.log(
      `contact-change step 1 done kc=${record.keycloakId.substring(0, 8)}... method=${record.oldMethod ?? 'otp'}`,
    );

    return { oldVerified: true, alreadyVerified: false };
  }

  private async verifyOld(record: ContactChangeRecord, code: string | null): Promise<void> {
    const target = record.oldTarget ?? '';
    const method: ContactVerificationMethod = record.oldMethod ?? 'otp';

    if (method === 'call') {
      // Бросает `CallVerificationPending` (422 + retryAfter), если звонка ещё не было,
      // и `OtpExpired`, если окно истекло.
      await this.challenges.consumeCall({ target, purpose: 'change-contact-old' });
      return;
    }

    await this.challenges.verify({ target, purpose: 'change-contact-old', code: code ?? '' });
  }
}
