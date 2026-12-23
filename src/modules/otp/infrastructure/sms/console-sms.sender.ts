import { Injectable, Logger } from '@nestjs/common';
import { ServiceUnavailableError } from '@shared/domain/errors/service-unavailable.error';
import { SmsSender } from '../../domain/ports/sms-sender.port';
import { OtpPurpose } from '../../domain/otp-policy';
import { maskPhone } from '../../domain/target-mask';

/**
 * DEV-реализация SMS: код печатается в лог (нужен для smoke-проверки
 * `curl`-сценария из чек-листа). Plaintext-код в ответе API не отдаём.
 *
 * В проде этот биндинг остаётся только при отсутствии реального провайдера — и
 * тогда он **отказывает** (`503`), а не печатает код: иначе одно включение
 * настройки `phone.sms` превращало бы журнал контейнера в хранилище одноразовых
 * кодов (находка при проектировании настроек, ADR-0026).
 */
@Injectable()
export class ConsoleSmsSender implements SmsSender {
  private readonly logger = new Logger(ConsoleSmsSender.name);
  private readonly production = process.env.NODE_ENV === 'production';

  async send(params: { target: string; code: string; purpose: OtpPurpose }): Promise<void> {
    this.refuseInProduction('send');
    this.logger.log(
      `[dev-sms] purpose=${params.purpose} to=${maskPhone(params.target)} code=${params.code}`,
    );
  }

  async sendText(params: { target: string; text: string }): Promise<void> {
    this.refuseInProduction('sendText');
    this.logger.log(`[dev-sms] to=${maskPhone(params.target)} text=${params.text}`);
  }

  private refuseInProduction(operation: string): void {
    if (!this.production) return;

    this.logger.error(
      `[dev-sms] ${operation} refused: no real SMS provider (SMSRU_SMS_ENABLED/SMSRU_API_ID) in production`,
    );
    throw new ServiceUnavailableError('SMS delivery is unavailable');
  }
}
