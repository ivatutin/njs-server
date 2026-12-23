import { Inject, Injectable, Logger } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import { ServiceUnavailableError } from '@shared/domain/errors/service-unavailable.error';
import { OTP_CHALLENGES, OtpChallenges } from '@shared/application/otp-challenges.interface';
import {
  USER_CONTACTS,
  UserContacts,
  UserContactsSnapshot,
} from '@shared/application/user-contacts.interface';
import {
  CONTACT_CHANGE_NOTIFIER,
  ContactChangeNotifier,
} from '@shared/application/contact-change-notifier.interface';
import { UserNotFoundError } from '@shared/domain/errors/user-not-found.error';
import { OldContactNotVerifiedError } from '@shared/domain/errors/old-contact-not-verified.error';
import { maskEmail, maskPhone } from '@shared/domain/target-mask';
import { ChangeTokenExpiredError } from '../../../domain/errors/change-token-expired.error';
import { ContactChangeUnavailableError } from '../../../domain/errors/contact-change-unavailable.error';
import { IDENTITY_ADMIN, IdentityAdminPort } from '../../../domain/ports/identity-admin.port';
import {
  CHANGE_TOKEN_STORE,
  ChangeTokenStore,
  ContactChangeRecord,
  ContactVerificationMethod,
} from '../../../domain/ports/change-token-store.port';
import { RevokeUserAccessUseCase } from '../revoke-user-access/revoke-user-access.use-case';
import { RevokeUserAccessCommand } from '../revoke-user-access/revoke-user-access.command';
import { VerifyContactChangeCommand } from './verify-contact-change.command';

/** Сколько раз пробуем записать контакт в Keycloak до компенсации (ADR-0017 §3). */
const KEYCLOAK_MAX_ATTEMPTS = 3;

export interface VerifyContactChangeResult {
  user: UserContactsSnapshot;
}

/**
 * Шаг 2 смены контакта (ADR-0017 ред. 2) — порядок операций зафиксирован координатором:
 *
 * 1. проверка кодов (`OTP_CHALLENGES.verify` по паре target+purpose);
 * 2. **отзыв доступа** (`RevokeUserAccessUseCase`, ADR-0018) — **до** применения, иначе состояние
 *    «применено, но не отозвано» достижимо, а `503` становится неправдой для клиента;
 * 3. shadow-БД: транзакционная смена контакта (внутри — ре-чек занятости);
 * 4. Keycloak: `email`/`phoneNumber` + verified, ретраи 3×;
 * 5. успех → `applied` (повтор `verify` отвечает `200` идемпотентно до TTL токена).
 *
 * Сбой Keycloak после записи в shadow → компенсация (откат shadow) и `503` **с сохранением**
 * `changeToken`: ничего не применено, повтор разрешён (семантика B2-1). Если не удалась и
 * компенсация — смена помечается `failed`, пишется алерт-лог `contact_change_failed`, и повторный
 * `verify` уже ничего не применяет (drift разбирается руками, детектор — долг после Auth v1).
 */
@Injectable()
export class VerifyContactChangeUseCase implements UseCase<
  VerifyContactChangeCommand,
  VerifyContactChangeResult
> {
  private readonly logger = new Logger(VerifyContactChangeUseCase.name);

  constructor(
    @Inject(CHANGE_TOKEN_STORE) private readonly changes: ChangeTokenStore,
    @Inject(OTP_CHALLENGES) private readonly challenges: OtpChallenges,
    @Inject(USER_CONTACTS) private readonly contacts: UserContacts,
    @Inject(IDENTITY_ADMIN) private readonly identityAdmin: IdentityAdminPort,
    private readonly revokeAccess: RevokeUserAccessUseCase,
    @Inject(CONTACT_CHANGE_NOTIFIER) private readonly notifier: ContactChangeNotifier,
  ) {}

  async execute(cmd: VerifyContactChangeCommand): Promise<VerifyContactChangeResult> {
    const record = await this.changes.find(cmd.changeToken);
    if (!record) throw new ChangeTokenExpiredError();

    const kcShort = record.keycloakId.substring(0, 8);

    // Идемпотентность (решение координатора 2a): повтор после успеха — тот же `200 UserDto`.
    if (record.status === 'applied') {
      const current = await this.contacts.find(record.keycloakId);
      if (!current) throw new UserNotFoundError(`keycloakId=${record.keycloakId}`);
      this.logger.log(`contact-change verify repeat (already applied) kc=${kcShort}...`);
      return { user: current };
    }

    // Инцидент: компенсация не удалась, повторять применение нельзя.
    if (record.status === 'failed') {
      this.logger.error(
        `contact_change_failed (terminal) kc=${kcShort}... reason=${record.failureReason ?? 'n/a'}`,
      );
      throw new ServiceUnavailableError('Contact change is in a failed state');
    }

    // 1. Шаг 1 мастера — текущий контакт (ADR-0017 ред. 5, контракт v1.10).
    //    Обычно он уже подтверждён через `verify-old`; `oldCode` принимаем для обратной
    //    совместимости со старым клиентом. Без подтверждения смену не применяем.
    if (record.requiresOldChallenge && record.oldVerified !== true) {
      if (!cmd.oldCode) throw new OldContactNotVerifiedError();

      await this.verifyChallenge(
        record.oldTarget ?? '',
        'change-contact-old',
        record.oldMethod ?? 'otp',
        cmd.oldCode,
      );
      await this.changes.markOldVerified(cmd.changeToken);
    }

    // 2. Шаг 2 — новый контакт: код из письма/SMS либо подтверждённый звонок.
    await this.verifyChallenge(
      record.target,
      'change-contact-new',
      record.newMethod,
      cmd.newCode ?? null,
    );

    const before = await this.contacts.find(record.keycloakId);
    if (!before) throw new UserNotFoundError(`keycloakId=${record.keycloakId}`);

    // 2. Отзыв доступа — ДО применения (координатор). Падение → 503, контакт не тронут.
    await this.revokeAccess.execute(
      new RevokeUserAccessCommand(record.keycloakId, 'contact-change'),
    );

    // 3. Shadow: транзакционная смена контакта (внутри — ре-чек занятости).
    const applied = await this.contacts.applyVerifiedChange({
      keycloakId: record.keycloakId,
      ...(record.channel === 'email' ? { email: record.target } : { phone: record.target }),
    });

    // 4. Keycloak с ретраями.
    const written = await this.writeToKeycloak(record);
    if (!written) {
      const compensated = await this.rollbackTo(before);

      if (compensated) {
        // B2-1: ничего не применено, changeToken жив, повтор разрешён.
        this.logger.error(
          `contact_change_failed (compensated, retry allowed) kc=${kcShort}... ` +
            `channel=${record.channel} want=${this.mask(record.channel, record.target)} ` +
            `actual=${this.mask(record.channel, this.currentTarget(before, record.channel))}`,
        );
        throw new ContactChangeUnavailableError();
      }

      // Компенсация не удалась — инцидент/drift: фиксируем и зовём разбор руками.
      await this.markFailedSafe(cmd.changeToken, 'keycloak write failed and rollback failed');
      this.logger.error(
        `contact_change_failed (drift, manual fix required) kc=${kcShort}... ` +
          `channel=${record.channel} want=${this.mask(record.channel, record.target)} ` +
          `actual=${this.mask(record.channel, this.currentTarget(before, record.channel))}`,
      );
      throw new ServiceUnavailableError('Contact change failed and could not be rolled back');
    }

    // 5. Успех: смена применена; повтор `verify` идемпотентен до TTL токена.
    await this.changes.markApplied(cmd.changeToken);
    this.logger.log(`contact-change applied kc=${kcShort}... channel=${record.channel}`);

    // Уведомления новому и прежнему контакту (ADR-0017 §6, I1) — best-effort: смена уже
    // применена, поэтому падение доставки логируем и не превращаем успех в ошибку.
    await this.notifySafe(record, before);

    return { user: applied };
  }

  /**
   * Подтверждение одного контакта способом, зафиксированным в смене (ADR-0026):
   * - `otp` — код из SMS/письма (`OtpInvalid`/`OtpExpired` при ошибке);
   * - `call` — дозвон подтверждён провайдером, челлендж закрывается одноразово
   *   (`OtpExpired`, если звонка ещё не было или окно истекло).
   */
  private async verifyChallenge(
    target: string,
    purpose: 'change-contact-new' | 'change-contact-old',
    method: ContactVerificationMethod,
    code: string | null,
  ): Promise<void> {
    if (method === 'call') {
      await this.challenges.consumeCall({ target, purpose });
      return;
    }

    await this.challenges.verify({ target, purpose, code: code ?? '' });
  }

  private async notifySafe(
    record: ContactChangeRecord,
    before: UserContactsSnapshot,
  ): Promise<void> {
    try {
      await this.notifier.notifyChanged({
        keycloakId: record.keycloakId,
        channel: record.channel,
        newValue: record.target,
        oldValue: this.currentTarget(before, record.channel) || null,
      });
    } catch (err) {
      this.logger.warn(`contact-change notification failed: ${(err as Error).message}`);
    }
  }

  /** Запись контакта в Keycloak с ретраями; `false` — попытки исчерпаны. */
  private async writeToKeycloak(record: ContactChangeRecord): Promise<boolean> {
    const params =
      record.channel === 'email'
        ? { keycloakId: record.keycloakId, email: record.target, emailVerified: true }
        : { keycloakId: record.keycloakId, phone: record.target, phoneVerified: true };

    for (let attempt = 1; attempt <= KEYCLOAK_MAX_ATTEMPTS; attempt += 1) {
      try {
        await this.identityAdmin.updateContacts(params);
        return true;
      } catch (err) {
        this.logger.warn(
          `contact-change: keycloak update attempt ${attempt}/${KEYCLOAK_MAX_ATTEMPTS} failed: ${(err as Error).message}`,
        );
      }
    }

    return false;
  }

  /** Компенсация: возвращаем контакты к состоянию «до». `false` — откат не удался. */
  private async rollbackTo(before: UserContactsSnapshot): Promise<boolean> {
    try {
      await this.contacts.rollback({
        keycloakId: before.keycloakId,
        email: before.email,
        phone: before.phone,
        emailVerifiedAt: before.emailVerifiedAt,
        phoneVerifiedAt: before.phoneVerifiedAt,
      });
      return true;
    } catch (err) {
      this.logger.error(`contact-change rollback failed: ${(err as Error).message}`);
      return false;
    }
  }

  /** Пометка `failed` не должна подменять исходную ошибку — глушим её с логом. */
  private async markFailedSafe(token: string, reason: string): Promise<void> {
    try {
      await this.changes.markFailed(token, reason);
    } catch (err) {
      this.logger.error(
        `contact-change: could not mark change as failed: ${(err as Error).message}`,
      );
    }
  }

  private currentTarget(user: UserContactsSnapshot, channel: 'email' | 'phone'): string {
    return (channel === 'email' ? user.email : user.phone) ?? '';
  }

  /** В логи уходит только маска: полные контакты — PII (ADR-0017 §7). */
  private mask(channel: 'email' | 'phone', value: string): string {
    if (!value) return 'none';
    return channel === 'email' ? maskEmail(value) : maskPhone(value);
  }
}
