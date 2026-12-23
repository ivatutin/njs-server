import { ConfigService } from '@nestjs/config';
import { InvalidTokenError } from '../../src/modules/auth/domain/errors/invalid-token.error';

// jwks-rsa тянет ESM-only jose, который Jest (CJS) не парсит; верификатор в этом тесте не нужен.
jest.mock('jwks-rsa', () => ({ JwksClient: jest.fn() }));

import { KeycloakAdapter } from '../../src/modules/auth/infrastructure/keycloak/keycloak.adapter';
import type { KeycloakHttpClient } from '../../src/modules/auth/infrastructure/keycloak/keycloak-http.client';
import type { KeycloakJwtVerifier } from '../../src/modules/auth/infrastructure/keycloak/keycloak-jwt.verifier';
import { ServiceUnavailableError } from '../../src/shared/domain/errors/service-unavailable.error';

function axiosError(status: number | null, body?: unknown, code?: string): Error {
  return Object.assign(new Error(`HTTP ${status ?? code ?? 'network'}`), {
    isAxiosError: true,
    ...(code ? { code } : {}),
    ...(status === null ? {} : { response: { status, data: body } }),
  });
}

function build(refreshGrant: jest.Mock): KeycloakAdapter {
  const http = { refreshGrant } as unknown as KeycloakHttpClient;
  const jwtVerifier = {} as KeycloakJwtVerifier;
  const config = {
    get: jest.fn().mockReturnValue('app-backend'),
  } as unknown as ConfigService;
  return new KeycloakAdapter(http, jwtVerifier, config);
}

describe('KeycloakAdapter.refresh', () => {
  it('пробрасывает токены и expiresIn без изменений', async () => {
    const adapter = build(
      jest.fn().mockResolvedValue({
        access_token: 'new.at',
        refresh_token: 'new.rt',
        expires_in: 300,
      }),
    );

    await expect(adapter.refresh('old.rt')).resolves.toEqual({
      accessToken: 'new.at',
      refreshToken: 'new.rt',
      expiresIn: 300,
    });
  });

  it('400 invalid_grant → InvalidTokenError (401): сессия мертва', async () => {
    const adapter = build(
      jest.fn().mockRejectedValue(
        axiosError(400, { error: 'invalid_grant', error_description: 'Token is not active' }),
      ),
    );

    await expect(adapter.refresh('dead.rt')).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('5xx → ServiceUnavailableError (503): Keycloak сломан, сессию не трогаем', async () => {
    const adapter = build(jest.fn().mockRejectedValue(axiosError(503, { error: 'unavailable' })));

    await expect(adapter.refresh('rt')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('сеть без ответа (ECONNREFUSED) → 503', async () => {
    const adapter = build(jest.fn().mockRejectedValue(axiosError(null, undefined, 'ECONNREFUSED')));

    await expect(adapter.refresh('rt')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('таймаут (ECONNABORTED) → 503', async () => {
    const adapter = build(jest.fn().mockRejectedValue(axiosError(null, undefined, 'ECONNABORTED')));

    await expect(adapter.refresh('rt')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('прочие 4xx (invalid_client) → 503, а не 401: это ошибка конфигурации, не токена', async () => {
    const adapter = build(jest.fn().mockRejectedValue(axiosError(401, { error: 'invalid_client' })));

    await expect(adapter.refresh('rt')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('400 с другим кодом (invalid_request) → 503', async () => {
    const adapter = build(jest.fn().mockRejectedValue(axiosError(400, { error: 'invalid_request' })));

    await expect(adapter.refresh('rt')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });
});
