import { readRealmRoles, readRolesFromTokenPair } from '../../../src/modules/auth/application/services/access-token-roles';
import { TokenPair } from '../../../src/modules/auth/domain/ports/identity-provider.port';

/** Собирает «JWT» с нужным payload: подпись не проверяется by design (см. helper). */
function jwt(payload: unknown): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

describe('readRealmRoles (ADR-0020, phone-сценарии)', () => {
  it('читает роли реалма из payload access-токена', () => {
    const token = jwt({ realm_access: { roles: ['user', 'admin', 'offline_access'] } });

    expect(readRealmRoles(token)).toEqual(['user', 'admin', 'offline_access']);
  });

  it('возвращает пустой список, если ролей нет или формат иной', () => {
    expect(readRealmRoles(jwt({ sub: 'kc-1' }))).toEqual([]);
    expect(readRealmRoles(jwt({ realm_access: { roles: 'user' } }))).toEqual([]);
    expect(readRealmRoles(jwt({ realm_access: { roles: ['user', 42] } }))).toEqual(['user']);
  });

  it('не падает на мусоре вместо токена', () => {
    expect(readRealmRoles('')).toEqual([]);
    expect(readRealmRoles('not-a-jwt')).toEqual([]);
    expect(readRealmRoles('a.%%%.c')).toEqual([]);
  });

  it('берёт роли из пары токенов', () => {
    const tokens: TokenPair = {
      accessToken: jwt({ realm_access: { roles: ['user'] } }),
      refreshToken: 'refresh',
      expiresIn: 300,
    };

    expect(readRolesFromTokenPair(tokens)).toEqual(['user']);
  });
});
