import { EntityNotFoundError } from './entity-not-found.error';
import { ErrorCode } from './error-code';

/**
 * Номер подтверждён (код или звонок), но аккаунта с ним нет (контракт v1.12).
 * HTTP: 404.
 *
 * Почему это **не** ломает anti-enumeration: код отдаётся только после того, как клиент
 * предъявил `verificationToken` с purpose `sign-in` и совпадающим номером — то есть доказал
 * владение номером. Перебор номеров по-прежнему ничего не даёт: без звонка/кода ответ
 * остаётся прежним (`401 InvalidCredentials` для неверного кода и `422 OtpExpired` для
 * протухшего челленджа).
 *
 * Зачем код нужен: раньше человек, честно подтвердивший номер, получал «Неверные учётные
 * данные» — сообщение про ввод, которого он не делал. Теперь UI говорит правду и предлагает
 * зарегистрироваться (changelog v1.12 в `docs/auth-v1-contract.md`).
 */
export class PhoneNotRegisteredError extends EntityNotFoundError {
  readonly code = ErrorCode.PHONE_NOT_REGISTERED;

  constructor() {
    super('Account with this phone');
  }
}
