import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { KeycloakHttpBase, keycloakBaseOptions } from './keycloak-http-base';

/** Пользователь в представлении Keycloak Admin API (только нужные поля). */
export interface KeycloakAdminUserRepresentation {
  id: string;
  username?: string;
  email?: string;
  emailVerified?: boolean;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
  /** Наши атрибуты: `phoneNumber`, `phoneVerified` (ADR-0015). */
  attributes?: Record<string, string[]>;
}

/** Событие пользователя из Admin Events API. */
export interface KeycloakAdminEventRepresentation {
  type?: string;
  time?: number;
  userId?: string;
  details?: Record<string, string>;
}

interface ServiceAccountToken {
  access_token: string;
  expires_in: number;
}

/**
 * Тонкий клиент Keycloak Admin API: client_credentials-токен (кэшируется до
 * истечения, single-flight на конкурентные запросы) + нужные REST-вызовы.
 * Общий HTTP-базовый слой — `KeycloakHttpBase`.
 */
@Injectable()
export class KeycloakAdminClient extends KeycloakHttpBase {
  private readonly logger = new Logger(KeycloakAdminClient.name);
  private cachedToken: { value: string; expiresAt: number } | null = null;
  /** Один in-flight запрос токена: параллельные вызовы не плодят client_credentials. */
  private pendingToken: Promise<string> | null = null;

  constructor(config: ConfigService) {
    super(keycloakBaseOptions(config));
  }

  /** Создаёт пользователя; id берём из заголовка Location (Keycloak его отдаёт). */
  async createUser(representation: Record<string, unknown>): Promise<string | null> {
    const response = await axios.post(`${this.adminUrl}/users`, representation, await this.auth());
    const location = response.headers?.location as string | undefined;
    if (!location) return null;
    return location.split('/').filter(Boolean).pop() ?? null;
  }

  async findUsersByEmail(email: string): Promise<KeycloakAdminUserRepresentation[]> {
    const response = await axios.get<KeycloakAdminUserRepresentation[]>(`${this.adminUrl}/users`, {
      ...(await this.auth()),
      params: { email, exact: true },
    });
    return response.data;
  }

  /** Поиск по username: нужен phone-пользователям (у них нет email). */
  async findUsersByUsername(username: string): Promise<KeycloakAdminUserRepresentation[]> {
    const response = await axios.get<KeycloakAdminUserRepresentation[]>(`${this.adminUrl}/users`, {
      ...(await this.auth()),
      params: { username, exact: true },
    });
    return response.data;
  }

  /** Пользователь по id (`sub` токена); `null`, если его нет (Keycloak отдаёт 404). */
  async findUserById(userId: string): Promise<KeycloakAdminUserRepresentation | null> {
    try {
      const response = await axios.get<KeycloakAdminUserRepresentation>(
        `${this.adminUrl}/users/${userId}`,
        await this.auth(),
      );
      return response.data;
    } catch (err) {
      if ((err as { response?: { status?: number } })?.response?.status === 404) return null;
      throw err;
    }
  }

  /** Устанавливает пароль (не temporary — смена, а не приглашение). */
  async resetPassword(userId: string, password: string): Promise<void> {
    const auth = await this.auth();
    await axios.put(
      `${this.adminUrl}/users/${userId}/reset-password`,
      { type: 'password', value: password, temporary: false },
      {
        ...auth,
        headers: { ...auth.headers, 'Content-Type': 'application/json' },
      },
    );
  }

  /** Обновляет пользователя (PUT /users/{id}): email/emailVerified и наши атрибуты (ADR-0017). */
  async updateUser(userId: string, representation: Record<string, unknown>): Promise<void> {
    const auth = await this.auth();
    await axios.put(`${this.adminUrl}/users/${userId}`, representation, {
      ...auth,
      headers: { ...auth.headers, 'Content-Type': 'application/json' },
    });
  }

  /** Гасит все сессии пользователя (refresh-токены становятся недействительными). */
  async logoutUser(userId: string): Promise<void> {
    await axios.post(`${this.adminUrl}/users/${userId}/logout`, null, await this.auth());
  }

  /**
   * Просит Keycloak отправить письмо-подтверждение.
   *
   * `client_id` НЕ передаём: ссылка привязывается к клиенту, а у бэкенд-клиента
   * `app-backend` нет браузерного flow — с `client_id` ссылка уводит на страницу
   * логина вместо подтверждения. Когда у фронта появится свой Keycloak-клиент,
   * сюда можно добавить `client_id` + `redirect_uri`, чтобы возвращать
   * пользователя в приложение (сейчас фронт поллит `GET /users/me`).
   */
  async sendVerifyEmail(userId: string): Promise<void> {
    await axios.put(`${this.adminUrl}/users/${userId}/send-verify-email`, null, await this.auth());
  }

  /**
   * События пользователя. `dateFrom` Keycloak принимает ТОЛЬКО в формате
   * `yyyy-MM-dd` (ISO-8601 с временем отвечает 400) — поэтому окно задаётся датой.
   */
  async findUserEvents(params: {
    type: string;
    dateFrom: string;
    max?: number;
  }): Promise<KeycloakAdminEventRepresentation[]> {
    const response = await axios.get<KeycloakAdminEventRepresentation[]>(
      `${this.adminUrl}/events`,
      { ...(await this.auth()), params },
    );
    return response.data;
  }

  /**
   * Отправляет письмо с набором required actions (например, `UPDATE_PASSWORD`
   * для «забыл пароль»). `client_id` не передаём — по той же причине, что и в
   * `sendVerifyEmail` (у бэкенд-клиента нет браузерного flow).
   */
  async executeActionsEmail(
    userId: string,
    actions: string[],
    lifespanSeconds: number,
  ): Promise<void> {
    const params = new URLSearchParams({ lifespan: String(lifespanSeconds) });
    const auth = await this.auth();
    await axios.put(`${this.adminUrl}/users/${userId}/execute-actions-email`, actions, {
      ...auth,
      headers: { ...auth.headers, 'Content-Type': 'application/json' },
      params,
    });
  }

  /**
   * Прогрев «холодного» пути (batch-3): забирает service-account токен заранее,
   * чтобы первый `sign-up/phone` не платил за минт токена и TLS-хендшейк.
   */
  async warmUp(): Promise<void> {
    await this.accessToken();
  }

  private async auth(): Promise<{ headers: Record<string, string> }> {
    return { headers: { Authorization: `Bearer ${await this.accessToken()}` } };
  }

  private async accessToken(): Promise<string> {
    const now = Date.now();
    if (this.cachedToken && this.cachedToken.expiresAt > now + 5_000) {
      return this.cachedToken.value;
    }

    if (this.pendingToken === null) {
      this.pendingToken = this.fetchServiceToken().finally(() => {
        this.pendingToken = null;
      });
    }
    return this.pendingToken;
  }

  private async fetchServiceToken(): Promise<string> {
    const body = this.formBody({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });
    const response = await axios.post<ServiceAccountToken>(this.tokenUrl, body, this.formHeaders());

    this.cachedToken = {
      value: response.data.access_token,
      expiresAt: Date.now() + response.data.expires_in * 1000,
    };
    this.logger.debug('Obtained Keycloak service-account token');
    return this.cachedToken.value;
  }
}
