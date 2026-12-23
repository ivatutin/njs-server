import { ServiceUnavailableError } from '../../src/shared/domain/errors/service-unavailable.error';
import { ConsoleSmsSender } from '../../src/modules/otp/infrastructure/sms/console-sms.sender';

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

describe('ConsoleSmsSender (dev-заглушка, prod-guard ADR-0026)', () => {
  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    jest.restoreAllMocks();
  });

  it('в dev печатает код в лог и не падает', async () => {
    process.env.NODE_ENV = 'development';
    const sender = new ConsoleSmsSender();

    await expect(
      sender.send({ target: '+79990000122', code: '123456', purpose: 'sign-up' }),
    ).resolves.toBeUndefined();
    await expect(
      sender.sendText({ target: '+79990000122', text: 'Код подтверждения: 123456' }),
    ).resolves.toBeUndefined();
  });

  it('в production отказывает (503), а не печатает одноразовый код в журнал', async () => {
    process.env.NODE_ENV = 'production';
    const sender = new ConsoleSmsSender();

    await expect(
      sender.send({ target: '+79990000122', code: '123456', purpose: 'sign-up' }),
    ).rejects.toThrow(ServiceUnavailableError);
    await expect(
      sender.sendText({ target: '+79990000122', text: 'Код подтверждения: 123456' }),
    ).rejects.toThrow(ServiceUnavailableError);
  });
});
