import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import {
  isInvalidGrantError,
  KEYCLOAK_REFRESH_TIMEOUT_MS,
  KeycloakHttpClient,
} from '../../src/modules/auth/infrastructure/keycloak/keycloak-http.client';

const values: Record<string, string> = {
  'keycloak.url': 'http://localhost:8088',
  'keycloak.realm': 'app',
  'keycloak.clientId': 'app-backend',
  'keycloak.clientSecret': 'secret',
  'keycloak.issuer': 'http://localhost:8088/realms/app',
};

function build(): KeycloakHttpClient {
  const config = {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
  return new KeycloakHttpClient(config);
}

describe('KeycloakHttpClient.refreshGrant', () => {
  afterEach(() => jest.restoreAllMocks());

  it('шлёт refresh_token grant с таймаутом, чтобы зависший Keycloak давал 503, а не вечное ожидание', async () => {
    const post = jest.spyOn(axios, 'post').mockResolvedValue({
      data: { access_token: 'at', refresh_token: 'rt', expires_in: 300 },
    });

    await expect(build().refreshGrant('old.rt')).resolves.toMatchObject({ expires_in: 300 });

    expect(post).toHaveBeenCalledWith(
      'http://localhost:8088/realms/app/protocol/openid-connect/token',
      expect.any(URLSearchParams),
      expect.objectContaining({ timeout: KEYCLOAK_REFRESH_TIMEOUT_MS }),
    );
    const body = post.mock.calls[0][1] as URLSearchParams;
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('old.rt');
  });
});

describe('isInvalidGrantError', () => {
  function axiosError(status: number, data: unknown): Error {
    return Object.assign(new Error('axios'), { isAxiosError: true, response: { status, data } });
  }

  it('400 + invalid_grant — единственный «токен мёртв»', () => {
    expect(isInvalidGrantError(axiosError(400, { error: 'invalid_grant' }))).toBe(true);
  });

  it('400 с другим кодом — не invalid_grant', () => {
    expect(isInvalidGrantError(axiosError(400, { error: 'invalid_client' }))).toBe(false);
  });

  it('5xx с тем же телом — не invalid_grant', () => {
    expect(isInvalidGrantError(axiosError(503, { error: 'invalid_grant' }))).toBe(false);
  });

  it('сетевая ошибка без response — не invalid_grant', () => {
    expect(
      isInvalidGrantError(Object.assign(new Error('refused'), { isAxiosError: true })),
    ).toBe(false);
  });

  it('не-axios ошибка — не invalid_grant', () => {
    expect(isInvalidGrantError(new Error('boom'))).toBe(false);
  });
});
