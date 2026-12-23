import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { ServiceUnavailableError } from '../../src/shared/domain/errors/service-unavailable.error';
import { SmsRuSmsSender } from '../../src/modules/otp/infrastructure/sms/smsru-sms.sender';

function build(overrides: Record<string, unknown> = {}): SmsRuSmsSender {
  const values: Record<string, unknown> = {
    'smsru.apiId': 'api-secret',
    'smsru.baseUrl': 'https://sms.ru',
    'smsru.smsFrom': 'App',
    ...overrides,
  };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService;
  return new SmsRuSmsSender(config);
}

describe('SmsRuSmsSender (ADR-0026)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('шлёт код на номер без "+" и проверяет статус 100 у получателя', async () => {
    const post = jest.spyOn(axios, 'post').mockResolvedValue({
      data: { status: 'OK', sms: { '79255070602': { status_code: 100 } } },
    });

    await build().send({ target: '+7 925 507-06-02', code: '123456', purpose: 'sign-in' });

    const [url, body] = post.mock.calls[0] as [string, URLSearchParams];
    expect(url).toBe('https://sms.ru/sms/send');
    expect(body.get('to')).toBe('79255070602');
    expect(body.get('msg')).toBe('Код подтверждения: 123456');
    expect(body.get('from')).toBe('App');
  });

  it('без api_id — 503, а не тихая потеря кода', async () => {
    await expect(
      build({ 'smsru.apiId': '' }).send({ target: '+79990000122', code: '123456', purpose: 'sign-up' }),
    ).rejects.toThrow(ServiceUnavailableError);
  });

  it('провайдер отклонил сообщение — 503', async () => {
    jest.spyOn(axios, 'post').mockResolvedValue({
      data: { status: 'OK', sms: { '79255070602': { status_code: 202 } } },
    });

    await expect(
      build().send({ target: '+79990000122', code: '123456', purpose: 'sign-up' }),
    ).rejects.toThrow(ServiceUnavailableError);
  });

  it('сетевой сбой — 503 (номер в лог не пишется)', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('ETIMEDOUT'));

    await expect(
      build().send({ target: '+79990000122', code: '123456', purpose: 'sign-up' }),
    ).rejects.toThrow(ServiceUnavailableError);
  });
});
