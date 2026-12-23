import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { ServiceUnavailableError } from '@shared/domain/errors/service-unavailable.error';
import { OtpPurpose } from '../../domain/otp-policy';
import { SmsSender } from '../../domain/ports/sms-sender.port';

interface SmsSendResponse {
  status?: string;
  status_code?: number | string;
  status_text?: string;
  sms?: Record<string, { status?: string; status_code?: number | string; status_text?: string }>;
}

/** `sms/send`: сообщение принято провайдером (код 100 на конкретного получателя). */
const RECIPIENT_STATUS_OK = 100;

/**
 * Боевая отправка SMS — SMS.ru (`POST /sms/send`, ADR-0026).
 *
 * Канал включается **только** настройкой `phone.sms` (по умолчанию выключен).
 * Двойной предохранитель: биндинг реального отправителя требует
 * `SMSRU_SMS_ENABLED=true` и `SMSRU_API_ID`, а доступность канала проверяется
 * ещё и на уровне настроек, поэтому «включили флаг, а провайдера нет» не
 * приводит к тихой потере кодов.
 *
 * Отказ провайдера — `503` (как у email-канала): код, который никуда не ушёл, не
 * должен жить в челлендже, а клиент обязан увидеть «канал недоступен», а не «код
 * отправлен».
 */
@Injectable()
export class SmsRuSmsSender implements SmsSender {
  private static readonly TIMEOUT_MS = 5_000;

  private readonly logger = new Logger(SmsRuSmsSender.name);
  private readonly apiId: string;
  private readonly baseUrl: string;
  private readonly from: string;

  constructor(config: ConfigService) {
    this.apiId = config.get<string>('smsru.apiId') ?? '';
    this.baseUrl = config.get<string>('smsru.baseUrl') ?? 'https://sms.ru';
    this.from = config.get<string>('smsru.smsFrom') ?? '';
  }

  async send(params: { target: string; code: string; purpose: OtpPurpose }): Promise<void> {
    // Текст без бренда/PII: в SMS уходит только код и смысл сообщения.
    await this.deliver(params.target, `Код подтверждения: ${params.code}`);
  }

  async sendText(params: { target: string; text: string }): Promise<void> {
    await this.deliver(params.target, params.text);
  }

  private async deliver(target: string, text: string): Promise<void> {
    if (!this.apiId) {
      this.logger.error('SMSRU_API_ID is not configured — SMS delivery is unavailable');
      throw new ServiceUnavailableError('SMS delivery is unavailable');
    }

    const body = new URLSearchParams({
      api_id: this.apiId,
      to: toProviderPhone(target),
      msg: text,
      json: '1',
    });
    if (this.from) body.set('from', this.from);

    try {
      const { data } = await axios.post<SmsSendResponse>(`${this.baseUrl}/sms/send`, body, {
        timeout: SmsRuSmsSender.TIMEOUT_MS,
      });

      if (!this.accepted(data)) {
        throw new Error(
          `sms/send rejected: status_code=${data.status_code ?? 'n/a'} ${data.status_text ?? ''}`,
        );
      }
    } catch (cause) {
      // Номер в лог не пишем (PII), только причину отказа провайдера.
      this.logger.error(`sms/send failed: ${describe(cause)}`);
      throw new ServiceUnavailableError('SMS delivery is unavailable');
    }
  }

  /** `status: OK` на запрос и `status_code: 100` на получателя. */
  private accepted(data: SmsSendResponse): boolean {
    if (data.status !== 'OK' || !data.sms) return false;
    return Object.values(data.sms).some(
      (recipient) => Number(recipient.status_code) === RECIPIENT_STATUS_OK,
    );
  }
}

/** SMS.ru ждёт номер без `+`: `79255070602`. */
function toProviderPhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
