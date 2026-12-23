import { ErrorCode } from '../../../src/shared/domain/errors/error-code';

/**
 * Реестр кодов ошибок — транспортный контракт с клиентом (ADR-0012).
 *
 * Снапшот фиксирует **весь** реестр `ErrorCode`: аддитивное добавление кода видно сразу
 * (нужно обновить снапшот), переименование/удаление строки — ломает тест.
 * Это бэкенд-половина гардрейла против drift из «Протокола расширения контракта ошибок»
 * (`docs/auth-v1-contract.md`); фронт-половина — `ERROR_MESSAGES: Record<ErrorCode, string>`.
 *
 * Специфичных для шаблона правил нет: реестр совпадает с контрактом auth v1.12 **без** кодов
 * v1.11 (product-specific) и без video-кодов — те в шаблон не переносятся.
 */
describe('ErrorCode registry', () => {
  it('совпадает со снапшотом (контракт auth v1.12, без v1.11 и video)', () => {
    expect(ErrorCode).toMatchSnapshot();
  });

  it('все значения — непустые строки контракта и уникальны', () => {
    const values = Object.values(ErrorCode);
    expect(values.length).toBeGreaterThan(0);
    for (const code of values) {
      expect(typeof code).toBe('string');
      expect(code.trim().length).toBeGreaterThan(0);
    }
    expect(new Set(values).size).toBe(values.length);
  });

  it('в реестре нет кодов v1.11 и video-кодов (product-specific, вне шаблона)', () => {
    const values = Object.values(ErrorCode);
    const excluded = [
      'StreamerRequestAlreadyPending',
      'StreamerRoleAlreadyAssigned',
      'StreamerRequestNotFound',
      'StreamerRequestAlreadyDecided',
      'StreamerRequestRateLimited',
      'StreamNotFound',
      'StreamNotEditable',
      'StreamNotLive',
      'StreamerRoleRequired',
      'RecordingNotFailed',
      'RecordingNotFound',
      'RecordingInProgress',
      'InvalidStreamKey',
      'StreamAlreadyPublished',
      'FeatureDisabled',
    ];
    for (const code of excluded) {
      expect(values).not.toContain(code);
    }
  });

  it('реестр покрывает коды контракта v1.12 по строкам (основной набор)', () => {
    const values: Set<string> = new Set(Object.values(ErrorCode));
    const contractCodes = [
      'InvalidCredentials',
      'ContactAlreadyExists',
      'ContactNotFound',
      'ContactAlreadyVerified',
      'PasswordPolicyViolation',
      'TermsNotAccepted',
      'OtpInvalid',
      'OtpExpired',
      'OtpTooManyAttempts',
      'OtpRateLimited',
      'VerificationTokenInvalid',
      'VerificationTokenExpired',
      'ReauthTokenInvalid',
      'ReauthTokenExpired',
      'ChangeTokenExpired',
      'ContactChangeAlreadyPending',
      'InvalidToken',
      'InvalidContacts',
      'UserNotFound',
      'SocialAuthFailed',
      'ProviderAccountLinked',
      'Forbidden',
      'Service Unavailable',
      'ProfileNameInvalid',
      'Unauthorized',
      'PhoneAuthDisabled',
      'VerificationChannelDisabled',
      'SettingInvalid',
      'SettingConflict',
      'CallVerificationPending',
      'OldContactNotVerified',
      'PhoneNotRegistered',
    ];
    for (const code of contractCodes) {
      expect(values.has(code)).toBe(true);
    }
  });
});
