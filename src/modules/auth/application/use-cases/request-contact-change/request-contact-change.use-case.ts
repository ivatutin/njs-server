import { Inject, Injectable, Logger } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import { OTP_CHALLENGES, OtpChallenges } from '@shared/application/otp-challenges.interface';
import {
  PHONE_VERIFICATION_POLICY,
  PhoneVerificationPolicy,
} from '@shared/application/phone-verification-policy.interface';
import {
  USER_CONTACTS,
  UserContacts,
  UserContactsSnapshot,
} from '@shared/application/user-contacts.interface';
import { ContactAlreadyExistsError } from '@shared/domain/errors/contact-already-exists.error';
import { OtpRateLimitedError } from '@shared/domain/errors/otp-rate-limited.error';
import { UserNotFoundError } from '@shared/domain/errors/user-not-found.error';
import { VerificationChannelDisabledError } from '@shared/domain/errors/verification-channel-disabled.error';
import { ContactChangeAlreadyPendingError } from '../../../domain/errors/contact-change-already-pending.error';
import {
  CHANGE_TOKEN_STORE,
  ChangeTokenStore,
  ContactVerificationMethod,
} from '../../../domain/ports/change-token-store.port';
import { RequestContactChangeCommand } from './request-contact-change.command';

/** Ответ `POST /users/me/contact-change/request` (контракт v1.3, расширен v1.9). */
export interface RequestContactChangeResult {
  changeToken: string;
  requiresOldChallenge: boolean;
  oldChallengeId: string | null;
  newChallengeId: string;
  /** Чем подтверждается новый контакт (ADR-0026) — фронт рисует либо код, либо звонок. */
  newMethod: ContactVerificationMethod;
  /** Чем подтверждается старый контакт; `null` — второй челлендж не создавался. */
  oldMethod: ContactVerificationMethod | null;
  /** Номер для звонка по **новому** контакту (только `newMethod='call'`). */
  newCallTo: string | null;
  /** Номер для звонка по **старому** контакту (только `oldMethod='call'`). */
  oldCallTo: string | null;
}

type ContactChannel = 'email' | 'phone';

/** Кому уходит второй челлендж и каким способом. */
interface OldContactChallenge {
  channel: ContactChannel;
  target: string;
  method: ContactVerificationMethod;
}

/**
 * Шаг 1 смены контакта (ADR-0017): проверки → два челленджа → запись смены.
 *
 * Порядок проверок специально от дешёвых к дорогим: пользователь → нормализация и занятость
 * контакта (`409` до отправки кодов) → личный лимит (I8) → отправка кодов → запись `changeToken`.
 * Контакт в логи не пишем (PII), пишем только id челленджей.
 */
@Injectable()
export class RequestContactChangeUseCase implements UseCase<
  RequestContactChangeCommand,
  RequestContactChangeResult
> {
  private readonly logger = new Logger(RequestContactChangeUseCase.name);

  constructor(
    @Inject(USER_CONTACTS) private readonly contacts: UserContacts,
    @Inject(OTP_CHALLENGES) private readonly challenges: OtpChallenges,
    @Inject(CHANGE_TOKEN_STORE) private readonly changes: ChangeTokenStore,
    @Inject(PHONE_VERIFICATION_POLICY) private readonly policy: PhoneVerificationPolicy,
  ) {}

  async execute(cmd: RequestContactChangeCommand): Promise<RequestContactChangeResult> {
    const user = await this.contacts.find(cmd.keycloakId);
    if (!user) throw new UserNotFoundError(`keycloakId=${cmd.keycloakId}`);

    const target = this.contacts.normalize(cmd.channel, cmd.newValue);
    const current = cmd.channel === 'email' ? user.email : user.phone;
    if (current === target) throw new ContactAlreadyExistsError();
    if (await this.contacts.isContactTaken({ [cmd.channel]: target })) {
      throw new ContactAlreadyExistsError();
    }

    // Одна активная смена: проверяем **до** отправки кодов. Иначе лимиты OTP срабатывают раньше
    // и пользователь вместо «смена уже идёт → cancel» получает OtpRateLimited (нашлось на приёмке).
    if (await this.changes.hasActive(cmd.keycloakId)) {
      throw new ContactChangeAlreadyPendingError();
    }

    // Личный лимит: у каждого нового контакта своей истории лимитов нет, поэтому перебор
    // «новых» адресов ловится только здесь (ADR-0017 §7, I8). Код ошибки — тот же, что у OTP-лимитов.
    const quota = await this.changes.consumeUserQuota(cmd.keycloakId);
    if (!quota.allowed) throw new OtpRateLimitedError(quota.retryAfterSeconds);

    // Телефонный канал целиком выключен — менять телефон нечем (403 PhoneAuthDisabled).
    if (cmd.channel === 'phone') await this.policy.assertPhoneAuthEnabled();
    const newMethod = await this.resolveNewMethod(cmd);
    const old = await this.pickOldContact(user, cmd.channel);

    const newChallenge = await this.startChallenge({
      channel: cmd.channel,
      target,
      purpose: 'change-contact-new',
      method: newMethod,
      ip: cmd.ip ?? null,
    });

    const oldChallenge = old
      ? await this.startChallenge({
          channel: old.channel,
          target: old.target,
          purpose: 'change-contact-old',
          method: old.method,
          ip: cmd.ip ?? null,
        })
      : null;

    const created = await this.changes.create({
      keycloakId: cmd.keycloakId,
      channel: cmd.channel,
      target,
      newMethod,
      oldTarget: old?.target ?? null,
      oldMethod: old?.method ?? null,
      newCallTo: newChallenge.callTo ?? null,
      oldCallTo: oldChallenge?.callTo ?? null,
      requiresOldChallenge: old !== null,
      newChallengeId: newChallenge.challengeId,
      oldChallengeId: oldChallenge?.challengeId ?? null,
    });

    this.logger.log(
      `contact-change requested kc=${cmd.keycloakId.substring(0, 8)}... channel=${cmd.channel} ` +
        `new=${newChallenge.challengeId}(${newMethod}) ` +
        `old=${oldChallenge?.challengeId ?? 'none'}${old ? `(${old.method})` : ''}`,
    );

    return {
      changeToken: created.token,
      requiresOldChallenge: old !== null,
      oldChallengeId: oldChallenge?.challengeId ?? null,
      newChallengeId: newChallenge.challengeId,
      newMethod,
      oldMethod: old?.method ?? null,
      newCallTo: newChallenge.callTo ?? null,
      oldCallTo: oldChallenge?.callTo ?? null,
    };
  }

  /**
   * Способ подтверждения нового контакта (ADR-0026):
   * - `email` — всегда код из письма;
   * - `phone` — явный `method` из запроса (UI выбрал канал) либо канал по умолчанию из
   *   настроек; выбранный канал проходит гейт (`403 VerificationChannelDisabled`).
   */
  private async resolveNewMethod(
    cmd: RequestContactChangeCommand,
  ): Promise<ContactVerificationMethod> {
    if (cmd.channel === 'email') return 'otp';

    const method = cmd.method ?? (await this.policy.defaultMethod());
    if (!method) {
      // `assertPhoneAuthEnabled` выше уже отсёк «оба канала выключены»; сюда попадаем
      // только при гонке (настройку выключили между проверками) — отдаём тот же 403.
      await this.policy.assertPhoneAuthEnabled();
      return 'otp';
    }

    await this.policy.assertChannel(method);
    return method;
  }

  /**
   * Кому уходит второй челлендж (ADR-0017 §6, I2): заменяемому контакту, если он подтверждён,
   * иначе — другому подтверждённому. Смена **email** без подтверждения старого контакта
   * запрещена решением координатора (иначе украденный пароль = постоянный захват аккаунта),
   * поэтому при наличии любого подтверждённого контакта второй челлендж обязателен.
   *
   * ADR-0026: способ подбирается отдельно от нового контакта — если старый номер подтверждён,
   * а SMS-канал выключен, используется звонок: дозвон **со** старого номера доказывает
   * владение так же, как код.
   */
  private async pickOldContact(
    user: UserContactsSnapshot,
    channel: ContactChannel,
  ): Promise<OldContactChallenge | null> {
    const { effective } = await this.policy.state();
    const phoneMethod: ContactVerificationMethod | null = effective.sms
      ? 'otp'
      : effective.call
        ? 'call'
        : null;

    if (channel === 'phone' && user.phone && user.phoneVerifiedAt && phoneMethod) {
      return { channel: 'phone', target: user.phone, method: phoneMethod };
    }
    if (user.email && user.emailVerifiedAt) {
      return { channel: 'email', target: user.email, method: 'otp' };
    }
    if (user.phone && user.phoneVerifiedAt && phoneMethod) {
      return { channel: 'phone', target: user.phone, method: phoneMethod };
    }

    // Подтверждённый телефон есть, но подтвердить его сейчас нечем (оба телефонных канала
    // выключены). Молча пропустить второй фактор нельзя: 403 честнее тихого ослабления —
    // пользователю нужно сначала добавить/подтвердить email.
    if (user.phoneVerifiedAt && !phoneMethod) {
      throw new VerificationChannelDisabledError('sms');
    }

    return null;
  }

  /** Старт челленджа нужным способом: код по каналу контакта либо обратный звонок. */
  private async startChallenge(params: {
    channel: ContactChannel;
    target: string;
    purpose: 'change-contact-new' | 'change-contact-old';
    method: ContactVerificationMethod;
    ip: string | null;
  }): Promise<{ challengeId: string; callTo: string | null }> {
    if (params.method === 'call') {
      const started = await this.challenges.startCall({
        target: params.target,
        purpose: params.purpose,
        ip: params.ip,
      });
      return { challengeId: started.challengeId, callTo: started.callTo };
    }

    const started = await this.challenges.start({
      channel: params.channel,
      target: params.target,
      purpose: params.purpose,
      ip: params.ip,
    });
    return { challengeId: started.challengeId, callTo: null };
  }
}
