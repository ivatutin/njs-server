import { SignInPhoneCommand } from '../../../src/modules/auth/application/use-cases/sign-in-phone/sign-in-phone.command';
import { SignInPhoneUseCase } from '../../../src/modules/auth/application/use-cases/sign-in-phone/sign-in-phone.use-case';
import { UserTokenMintService } from '../../../src/modules/auth/application/services/user-token-mint.service';
import { PhoneNotRegisteredError } from '../../../src/shared/domain/errors/phone-not-registered.error';
import { PendingMintStore } from '../../../src/modules/auth/domain/ports/pending-mint-store.port';
import { UserTokenIssuer } from '../../../src/modules/auth/domain/ports/user-token-issuer.port';
import { ContactLookup } from '../../../src/shared/application/contact-lookup.interface';
import { LoginHandleResolver } from '../../../src/shared/application/login-handle.interface';
import { UserProvisioning } from '../../../src/shared/application/user-provisioning.interface';
import { PhoneVerificationPolicy } from '../../../src/shared/application/phone-verification-policy.interface';
import { PhoneAuthDisabledError } from '../../../src/shared/domain/errors/phone-auth-disabled.error';
import { phonePolicyStub } from '../../support/phone-policy.stub';
import { VerificationTokenConsumer } from '../../../src/shared/application/verification-token-consumer.interface';
import { VerificationTokenExpiredError } from '../../../src/shared/domain/errors/verification-token-expired.error';
import { VerificationTokenInvalidError } from '../../../src/shared/domain/errors/verification-token-invalid.error';

const PHONE = '+79991234567';

describe('SignInPhoneUseCase', () => {
  let verification: jest.Mocked<VerificationTokenConsumer>;
  let contacts: jest.Mocked<ContactLookup>;
  let issuer: jest.Mocked<UserTokenIssuer>;
  let pendingMints: jest.Mocked<PendingMintStore>;
  let users: jest.Mocked<UserProvisioning>;
  let policy: jest.Mocked<PhoneVerificationPolicy>;
  let useCase: SignInPhoneUseCase;

  beforeEach(() => {
    verification = {
      consume: jest.fn().mockResolvedValue({ target: PHONE, purpose: 'sign-in' }),
    };
    contacts = {
      existsByPhone: jest.fn(),
      findKeycloakIdByPhone: jest.fn().mockResolvedValue('kc-1'),
    } as unknown as jest.Mocked<ContactLookup>;
    issuer = {
      startBackchannelAuth: jest.fn().mockResolvedValue({ authReqId: 'req-1', intervalSeconds: 5 }),
      exchangeBackchannelAuth: jest
        .fn()
        .mockResolvedValue({ accessToken: 'at', refreshToken: 'rt', expiresIn: 300 }),
      verifyChannelToken: jest.fn(),
      completeBackchannelAuth: jest.fn(),
    } as unknown as jest.Mocked<UserTokenIssuer>;
    pendingMints = { save: jest.fn(), consume: jest.fn() } as unknown as jest.Mocked<PendingMintStore>;
    const handles = {
      byPhone: jest.fn(),
      byEmail: jest.fn(),
      byKeycloakId: jest.fn().mockResolvedValue('usr_test_handle'),
    } as unknown as jest.Mocked<LoginHandleResolver>;
    users = {
      ensureFromIdentity: jest.fn(),
      syncRoles: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<UserProvisioning>;
    policy = phonePolicyStub();
    useCase = new SignInPhoneUseCase(
      verification,
      contacts,
      handles,
      new UserTokenMintService(issuer, pendingMints),
      users,
      policy,
    );
  });

  it('отказывает с PhoneAuthDisabled, когда телефонная авторизация выключена целиком (ADR-0026)', async () => {
    policy.assertPhoneAuthEnabled.mockRejectedValue(new PhoneAuthDisabledError());

    await expect(useCase.execute(new SignInPhoneCommand(PHONE, 'token'))).rejects.toThrow(
      PhoneAuthDisabledError,
    );
    expect(verification.consume).not.toHaveBeenCalled();
    expect(pendingMints.save).not.toHaveBeenCalled();
  });

  it('rejects an unknown verificationToken', async () => {
    verification.consume.mockResolvedValue(null);

    await expect(useCase.execute(new SignInPhoneCommand(PHONE, 'token'))).rejects.toThrow(
      VerificationTokenExpiredError,
    );
  });

  it('rejects a sign-up token used for sign-in', async () => {
    verification.consume.mockResolvedValue({ target: PHONE, purpose: 'sign-up' });

    await expect(useCase.execute(new SignInPhoneCommand(PHONE, 'token'))).rejects.toThrow(
      VerificationTokenInvalidError,
    );
  });

  it('после подтверждения номера неизвестный аккаунт даёт 404 PhoneNotRegistered (v1.12)', async () => {
    contacts.findKeycloakIdByPhone.mockResolvedValue(null);

    // Anti-enumeration не нарушен: до этой точки клиент уже предъявил валидный
    // verificationToken с purpose sign-in и тем же номером.
    await expect(useCase.execute(new SignInPhoneCommand(PHONE, 'token'))).rejects.toThrow(
      PhoneNotRegisteredError,
    );
    expect(issuer.startBackchannelAuth).not.toHaveBeenCalled();
    expect(pendingMints.save).not.toHaveBeenCalled();
  });

  it('без доказанного владения номером существование аккаунта не раскрывается', async () => {
    verification.consume.mockResolvedValue(null);

    // Протухший/чужой токен — прежняя ошибка, а не «номера нет в базе».
    await expect(useCase.execute(new SignInPhoneCommand(PHONE, 'token'))).rejects.toThrow(
      VerificationTokenExpiredError,
    );
    expect(contacts.findKeycloakIdByPhone).not.toHaveBeenCalled();
  });

  it('issues tokens for a registered number', async () => {
    const tokens = await useCase.execute(new SignInPhoneCommand(PHONE, 'token'));

    expect(contacts.findKeycloakIdByPhone).toHaveBeenCalledWith(PHONE);
    expect(pendingMints.save).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ loginHint: 'usr_test_handle', keycloakId: 'kc-1', purpose: 'sign-in' }),
    );
    expect(tokens).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresIn: 300 });
  });

  it('синхронизирует роли из выданного токена (phone-вход не публикует user-signed-in)', async () => {
    const realmToken = [
      Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url'),
      Buffer.from(JSON.stringify({ realm_access: { roles: ['user', 'admin'] } })).toString('base64url'),
      'sig',
    ].join('.');
    issuer.exchangeBackchannelAuth.mockResolvedValue({
      accessToken: realmToken,
      refreshToken: 'rt',
      expiresIn: 300,
    });

    await useCase.execute(new SignInPhoneCommand(PHONE, 'token'));

    expect(users.syncRoles).toHaveBeenCalledWith({
      keycloakId: 'kc-1',
      roles: ['user', 'admin'],
    });
  });

  it('не ломает вход, если синхронизация ролей упала', async () => {
    users.syncRoles.mockRejectedValue(new Error('db down'));

    await expect(useCase.execute(new SignInPhoneCommand(PHONE, 'token'))).resolves.toEqual({
      accessToken: 'at',
      refreshToken: 'rt',
      expiresIn: 300,
    });
  });
});
