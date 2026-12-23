import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import {
  KeycloakHttpBase,
  keycloakBaseOptions,
} from '@shared/infrastructure/keycloak/keycloak-http-base';

interface KeycloakTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  refresh_expires_in: number;
  token_type: string;
  scope?: string;
}

/**
 * Таймаут refresh-запроса, мс. Без него зависший Keycloak держит HTTP-запрос
 * до TCP-таймаута, и клиент получает «сеть», а не честный 503.
 */
export const KEYCLOAK_REFRESH_TIMEOUT_MS = 10_000;

/**
 * Keycloak отвечает `400 invalid_grant` на просроченный/отозванный refresh-токен —
 * это единственный случай, когда пользователя нужно разлогинить. Всё остальное
 * (5xx, сеть, таймаут, ошибки конфигурации клиента) — недоступность, а не «плохой токен».
 */
export function isInvalidGrantError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  const body = error.response?.data as { error?: unknown } | undefined;
  return status === 400 && body?.error === 'invalid_grant';
}

/**
 * Thin wrapper over Keycloak's OpenID Connect endpoints. Exposes only what
 * KeycloakAdapter needs; keeps axios out of the adapter and verifier files.
 */
@Injectable()
export class KeycloakHttpClient extends KeycloakHttpBase {
  private readonly issuer: string;

  constructor(config: ConfigService) {
    super(keycloakBaseOptions(config));
    this.issuer = config.get<string>('keycloak.issuer')!;
  }

  /** URL of the JWKS endpoint — public keys for verifying access tokens. */
  get certsUrl(): string {
    return `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect/certs`;
  }

  /**
   * Issuer URL — must match the `iss` claim inside Keycloak-issued JWTs.
   * Задаётся отдельным конфигом (`KEYCLOAK_ISSUER`), потому что адрес, по
   * которому приложение зовёт Keycloak, и адрес, которым Keycloak себя считает
   * (KC_HOSTNAME), могут различаться (см. ADR-0013).
   */
  get issuerUrl(): string {
    return this.issuer;
  }

  async passwordGrant(email: string, password: string): Promise<KeycloakTokenResponse> {
    const body = this.formBody({
      grant_type: 'password',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      username: email,
      password,
      scope: 'openid',
    });
    const { data } = await axios.post<KeycloakTokenResponse>(
      this.tokenUrl,
      body,
      this.formHeaders(),
    );
    return data;
  }

  async refreshGrant(refreshToken: string): Promise<KeycloakTokenResponse> {
    const body = this.formBody({
      grant_type: 'refresh_token',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: refreshToken,
    });
    const { data } = await axios.post<KeycloakTokenResponse>(this.tokenUrl, body, {
      headers: this.formHeaders().headers,
      timeout: KEYCLOAK_REFRESH_TIMEOUT_MS,
    });
    return data;
  }

  async logout(refreshToken: string): Promise<void> {
    const body = this.formBody({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: refreshToken,
    });
    await axios.post(this.logoutUrl, body, this.formHeaders());
  }

  /** CIBA шаг 1: заявка на backchannel-аутентификацию (ADR-0015). */
  async backchannelAuth(params: {
    loginHint: string;
    bindingMessage: string;
    scope?: string;
  }): Promise<{ auth_req_id: string; expires_in: number; interval?: number }> {
    const body = this.formBody({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      login_hint: params.loginHint,
      binding_message: params.bindingMessage,
      scope: params.scope ?? 'openid profile',
    });
    const { data } = await axios.post<{
      auth_req_id: string;
      expires_in: number;
      interval?: number;
    }>(this.cibaAuthUrl, body, this.formHeaders());
    return data;
  }

  /** CIBA шаг 4: обмен подтверждённой заявки на токены. */
  async cibaGrant(authReqId: string): Promise<KeycloakTokenResponse> {
    const body = this.formBody({
      grant_type: 'urn:openid:params:grant-type:ciba',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      auth_req_id: authReqId,
    });
    const { data } = await axios.post<KeycloakTokenResponse>(
      this.tokenUrl,
      body,
      this.formHeaders(),
    );
    return data;
  }

  /** CIBA шаг 3: решение канала — тем же Bearer-токеном, что пришёл в уведомлении. */
  async cibaCallback(params: { channelToken: string; decision: string }): Promise<void> {
    await axios.post(
      `${this.cibaAuthUrl}/callback`,
      { status: params.decision },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.channelToken}`,
        },
      },
    );
  }
}
