import { Inject, Injectable, Logger } from '@nestjs/common';
import { UseCase } from '@shared/application/use-case.interface';
import {
  LOGIN_HANDLE_RESOLVER,
  LoginHandleResolver,
} from '@shared/application/login-handle.interface';
import {
  USER_PROVISIONING,
  UserProvisioning,
} from '@shared/application/user-provisioning.interface';
import {
  PHONE_VERIFICATION_POLICY,
  PhoneVerificationPolicy,
} from '@shared/application/phone-verification-policy.interface';
import { CONTACT_LOOKUP, ContactLookup } from '@shared/application/contact-lookup.interface';
import {
  VERIFICATION_TOKEN_CONSUMER,
  VerificationTokenConsumer,
} from '@shared/application/verification-token-consumer.interface';
import { VerificationTokenExpiredError } from '@shared/domain/errors/verification-token-expired.error';
import { VerificationTokenInvalidError } from '@shared/domain/errors/verification-token-invalid.error';
import { PhoneNotRegisteredError } from '@shared/domain/errors/phone-not-registered.error';
import { TokenPair } from '../../../domain/ports/identity-provider.port';
import { UserTokenMintService } from '../../services/user-token-mint.service';
import { readRolesFromTokenPair } from '../../services/access-token-roles';
import { SignInPhoneCommand } from './sign-in-phone.command';

/**
 * Phone-вход (Phase 2, контракт v1.2; уточнение v1.12).
 *
 * `verificationToken` уже доказывает владение номером (код или звонок), поэтому
 * пароль не нужен. Anti-enumeration: **до** подтверждения владения номером ответ не
 * зависит от существования аккаунта — для неизвестного номера challenge выдаётся так же,
 * как для известного, и ни одного запроса в Keycloak не делается.
 *
 * После подтверждения владения (валидный `verificationToken` с purpose `sign-in` и тем же
 * номером) скрывать нечего: неизвестный номер получает `404 PhoneNotRegistered`, чтобы UI
 * мог предложить регистрацию вместо ложного «неверные учётные данные» (v1.12).
 */
@Injectable()
export class SignInPhoneUseCase implements UseCase<SignInPhoneCommand, TokenPair> {
  private readonly logger = new Logger(SignInPhoneUseCase.name);

  constructor(
    @Inject(VERIFICATION_TOKEN_CONSUMER)
    private readonly verification: VerificationTokenConsumer,
    @Inject(CONTACT_LOOKUP) private readonly contacts: ContactLookup,
    @Inject(LOGIN_HANDLE_RESOLVER) private readonly handles: LoginHandleResolver,
    private readonly mint: UserTokenMintService,
    @Inject(USER_PROVISIONING) private readonly users: UserProvisioning,
    @Inject(PHONE_VERIFICATION_POLICY) private readonly policy: PhoneVerificationPolicy,
  ) {}

  async execute(cmd: SignInPhoneCommand): Promise<TokenPair> {
    // ADR-0026: телефонный вход выключен целиком (оба канала) — отказ до проверки
    // токена, чтобы клиент получил явный `403 PhoneAuthDisabled`, а не «неверные данные».
    await this.policy.assertPhoneAuthEnabled();

    const proof = await this.verification.consume(cmd.verificationToken);
    if (!proof) throw new VerificationTokenExpiredError();
    if (proof.purpose !== 'sign-in' || proof.target !== cmd.phone) {
      throw new VerificationTokenInvalidError();
    }

    const keycloakId = await this.contacts.findKeycloakIdByPhone(cmd.phone);
    // Владение номером уже доказано токеном (строки выше) — скрывать нечего (v1.12).
    if (!keycloakId) throw new PhoneNotRegisteredError();

    // login_hint — handle (путь B, ADR-0017 ред.2): телефон в `login_hint` не уходит.
    // Фолбэк на телефон — только для строк, созданных до политики (handle отсутствует).
    const handle = await this.handles.byKeycloakId(keycloakId);

    const tokens = await this.mint.mint({
      loginHint: handle ?? cmd.phone,
      keycloakId,
      purpose: 'sign-in',
      phone: cmd.phone,
    });

    // Phone-вход не публикует `auth.user-signed-in` (событие живёт в email-входе),
    // поэтому роли shadow-строки синхронизируем здесь — иначе фронт видит пустые роли
    // и уводит пользователя не туда (найдено на приёмке 27.10.2026).
    await this.syncRoles(keycloakId, tokens);

    return tokens;
  }

  /** Роли — следствие состоявшегося входа: сбой синка не превращаем в отказ. */
  private async syncRoles(keycloakId: string, tokens: TokenPair): Promise<void> {
    try {
      await this.users.syncRoles({ keycloakId, roles: readRolesFromTokenPair(tokens) });
    } catch (err) {
      this.logger.warn(`role sync after phone sign-in failed: ${(err as Error).message}`);
    }
  }
}
