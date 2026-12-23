import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { KeycloakAdminClient } from '../../src/shared/infrastructure/keycloak/keycloak-admin.client';

const CONFIG: Record<string, string> = {
  'keycloak.url': 'http://localhost:8088',
  'keycloak.realm': 'app',
  'keycloak.clientId': 'app-backend',
  'keycloak.clientSecret': 'secret',
};

function build(): KeycloakAdminClient {
  const config = { get: (key: string) => CONFIG[key] } as unknown as ConfigService;
  return new KeycloakAdminClient(config);
}

const TOKEN_URL = 'http://localhost:8088/realms/app/protocol/openid-connect/token';

describe('KeycloakAdminClient (базовый слой + single-flight токена)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('конкурентные запросы берут один service-account токен (single-flight)', async () => {
    let resolveToken!: (value: unknown) => void;
    const tokenPromise = new Promise((resolve) => {
      resolveToken = resolve;
    });
    const post = jest.spyOn(axios, 'post').mockReturnValue(tokenPromise as never);
    const get = jest
      .spyOn(axios, 'get')
      .mockResolvedValue({ data: { id: 'u-1' } } as never);

    const client = build();
    const first = client.findUserById('u-1');
    const second = client.findUserById('u-2');

    expect(post).toHaveBeenCalledTimes(1);
    resolveToken({ data: { access_token: 'tok', expires_in: 300 } });
    await Promise.all([first, second]);

    expect(post).toHaveBeenCalledWith(
      TOKEN_URL,
      expect.any(URLSearchParams),
      expect.objectContaining({
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }),
    );
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0][1]).toEqual({ headers: { Authorization: 'Bearer tok' } });
    expect(get.mock.calls[1][1]).toEqual({ headers: { Authorization: 'Bearer tok' } });
  });

  it('кэширует токен между последовательными запросами', async () => {
    const post = jest
      .spyOn(axios, 'post')
      .mockResolvedValue({ data: { access_token: 'tok', expires_in: 300 } } as never);
    jest.spyOn(axios, 'get').mockResolvedValue({ data: [] } as never);

    const client = build();
    await client.findUsersByEmail('a@b.com');
    await client.findUsersByUsername('usr_1');

    expect(post).toHaveBeenCalledTimes(1);
  });

  it('ошибка получения токена пробрасывается, pending сбрасывается для повтора', async () => {
    const post = jest
      .spyOn(axios, 'post')
      .mockRejectedValueOnce(new Error('keycloak down'))
      .mockResolvedValueOnce({ data: { access_token: 'tok', expires_in: 300 } } as never);
    const get = jest.spyOn(axios, 'get').mockResolvedValue({ data: null } as never);

    const client = build();
    await expect(client.findUserById('u-1')).rejects.toThrow('keycloak down');

    await client.findUserById('u-1');
    expect(post).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('createUser берёт id из Location, а findUserById отдаёт null на 404', async () => {
    jest
      .spyOn(axios, 'post')
      .mockResolvedValueOnce({ data: { access_token: 'tok', expires_in: 300 } } as never)
      .mockResolvedValueOnce({
        headers: { location: 'http://localhost:8088/admin/realms/app/users/abc-123' },
      } as never);
    const get = jest.spyOn(axios, 'get').mockRejectedValue({ response: { status: 404 } });

    const client = build();
    await expect(client.createUser({ username: 'usr_1' })).resolves.toBe('abc-123');
    await expect(client.findUserById('missing')).resolves.toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });
});
