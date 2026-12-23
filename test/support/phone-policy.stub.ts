import {
  PhoneChannelsState,
  PhoneVerificationPolicy,
} from '../../src/shared/application/phone-verification-policy.interface';

/**
 * Разрешающая заглушка shared-порта `PHONE_VERIFICATION_POLICY` (ADR-0026).
 *
 * По умолчанию оба канала включены и ни один гейт не срабатывает — так юнит-тесты
 * сценариев остаются про свой сценарий, а не про настройки. Тесты «канал выключен»
 * подменяют нужный метод явно (`mockRejectedValue(new VerificationChannelDisabledError(...))`).
 */
export const PHONE_CHANNELS_ENABLED: PhoneChannelsState = {
  requested: { sms: true, call: true },
  effective: { sms: true, call: true },
  reasons: [],
};

export function phonePolicyStub(
  state: PhoneChannelsState = PHONE_CHANNELS_ENABLED,
): jest.Mocked<PhoneVerificationPolicy> {
  return {
    state: jest.fn().mockResolvedValue(state),
    isPhoneAuthEnabled: jest.fn().mockResolvedValue(state.effective.sms || state.effective.call),
    defaultMethod: jest
      .fn()
      .mockResolvedValue(state.effective.call ? 'call' : state.effective.sms ? 'otp' : null),
    assertPhoneAuthEnabled: jest.fn().mockResolvedValue(undefined),
    assertChannel: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<PhoneVerificationPolicy>;
}
