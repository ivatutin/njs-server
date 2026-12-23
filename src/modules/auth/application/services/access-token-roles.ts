import { TokenPair } from '../../domain/ports/identity-provider.port';

/**
 * Роли реалма из **уже выданного** access-токена (ADR-0020).
 *
 * Токен только что получен от Keycloak по TLS, поэтому подпись здесь не проверяется —
 * её проверяет `JwtAuthGuard` на входе в API. Здесь нужны только claims, чтобы
 * синхронизировать роли shadow-пользователя в phone-сценариях: они не публикуют
 * `auth.user-signed-in`, и без этого у пользователя остаются пустые роли.
 */
export function readRealmRoles(accessToken: string): string[] {
  const payload = accessToken.split('.')[1];
  if (!payload) {
    return [];
  }

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      realm_access?: { roles?: unknown };
    };
    const roles = claims.realm_access?.roles;
    return Array.isArray(roles)
      ? roles.filter((role): role is string => typeof role === 'string')
      : [];
  } catch {
    return [];
  }
}

/** Роли из пары токенов (access-токен всегда есть; при сбое чтения — пустой список). */
export function readRolesFromTokenPair(tokens: TokenPair): string[] {
  return readRealmRoles(tokens.accessToken);
}
