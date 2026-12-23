import type { ConfigService } from '@nestjs/config';

/** Общий набор параметров подключения к Keycloak (client credentials / OIDC). */
export interface KeycloakBaseOptions {
  baseUrl: string;
  realm: string;
  clientId: string;
  clientSecret: string;
}

export function keycloakBaseOptions(config: ConfigService): KeycloakBaseOptions {
  return {
    baseUrl: config.get<string>('keycloak.url')!,
    realm: config.get<string>('keycloak.realm')!,
    clientId: config.get<string>('keycloak.clientId')!,
    clientSecret: config.get<string>('keycloak.clientSecret')!,
  };
}

const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded' } as const;

/**
 * Общий базовый слой HTTP-клиентов Keycloak (15.12.2026): адреса realm/OIDC/Admin API
 * и form-хелперы. Использует глобальный `axios` (как и раньше, без отдельного инстанса),
 * поэтому тесты со шпионом `axios.post` и таймаут refresh остаются прежними.
 */
export abstract class KeycloakHttpBase {
  protected readonly baseUrl: string;
  protected readonly realm: string;
  protected readonly clientId: string;
  protected readonly clientSecret: string;

  constructor(options: KeycloakBaseOptions) {
    this.baseUrl = options.baseUrl;
    this.realm = options.realm;
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
  }

  /** `…/realms/<realm>/protocol/openid-connect/token`. */
  protected get tokenUrl(): string {
    return `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect/token`;
  }

  protected get logoutUrl(): string {
    return `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect/logout`;
  }

  protected get cibaAuthUrl(): string {
    return `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect/ext/ciba/auth`;
  }

  /** `…/admin/realms/<realm>`. */
  protected get adminUrl(): string {
    return `${this.baseUrl}/admin/realms/${this.realm}`;
  }

  protected formBody(entries: Record<string, string>): URLSearchParams {
    return new URLSearchParams(entries);
  }

  protected formHeaders(): { headers: typeof FORM_HEADERS } {
    return { headers: FORM_HEADERS };
  }
}
