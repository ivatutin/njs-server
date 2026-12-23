import { z } from 'zod';
import { APP_DEFAULTS } from './defaults';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_PORT: z.coerce.number().default(APP_DEFAULTS.port),
  APP_PATH_PREFIX: z.string().optional().default(APP_DEFAULTS.pathPrefix),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default(APP_DEFAULTS.logLevel),
  DATABASE_URL: z.string().url(),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  KEYCLOAK_URL: z.string().url(),
  KEYCLOAK_REALM: z.string(),
  KEYCLOAK_CLIENT_ID: z.string(),
  KEYCLOAK_CLIENT_SECRET: z.string(),
  // Ожидаемый issuer токенов; по умолчанию = KEYCLOAK_URL + /realms/ + KEYCLOAK_REALM
  KEYCLOAK_ISSUER: z.string().url().optional(),
  THROTTLE_TTL: z.coerce.number().default(60),
  THROTTLE_LIMIT: z.coerce.number().default(100),
  /**
   * Доверенный reverse-proxy (ADR-0028, политика IP): число доверенных хопов для
   * express `trust proxy`. 0 (по умолчанию) — `req.ip` = реальный peer;
   * N — клиентский адрес берётся из `x-forwarded-for` за N доверенных хопов.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().default(APP_DEFAULTS.trustProxyHops),
  /**
   * TTL access-токена Keycloak — должен совпадать с настройкой реалма. Из него считается TTL метки отзыва
   * доступа (ADR-0018, C4), поэтому значение живёт в одном месте.
   */
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(300),
  // Звонковая верификация телефона (SMS.ru callcheck, ADR-0014) и отправка SMS (ADR-0026)
  SMSRU_API_ID: z.string().optional().default(''),
  SMSRU_CALLCHECK_ENABLED: z.enum(['true', 'false']).optional().default('false'),
  /**
   * Боевая отправка SMS. Выключена по умолчанию: канал платный, а подтверждение
   * по умолчанию идёт обратным звонком (ADR-0026). Включать только вместе с
   * `phone.sms` в настройках — иначе канал останется недоступным (в проде
   * console-отправитель отказывает).
   */
  SMSRU_SMS_ENABLED: z.enum(['true', 'false']).optional().default('false'),
  SMSRU_SMS_FROM: z.string().optional().default(''),
  SMSRU_API_BASE_URL: z.string().url().optional().default('https://sms.ru'),
  SMSRU_DEV_CONFIRM_AFTER_SECONDS: z.coerce.number().int().nonnegative().default(15),
  // Транзакционная почта (DashaMail, ADR-0019). Пусто → dev-лог, а в production канал отказывает (503).
  DASHAMAIL_API_KEY: z.string().optional().default(''),
  DASHAMAIL_FROM_EMAIL: z.string().optional().default(''),
  DASHAMAIL_FROM_NAME: z.string().optional().default('Video Service'),
  DASHAMAIL_API_BASE_URL: z.string().url().optional().default('https://api.dashamail.com'),
  // Drift-детектор контактов shadow ↔ Keycloak (ADR-0017 §3): сверка и идемпотентная самопочинка
  CONTACT_DRIFT_DETECTOR_ENABLED: z.enum(['true', 'false']).optional().default('true'),
  CONTACT_DRIFT_DETECTOR_INTERVAL_SECONDS: z.coerce.number().int().positive().default(1800),
  CONTACT_DRIFT_HEAL_ENABLED: z.enum(['true', 'false']).optional().default('true'),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validate(config: Record<string, unknown>): EnvConfig {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const errors = result.error.format();
    throw new Error(`Environment validation failed:\n${JSON.stringify(errors, null, 2)}`);
  }
  return result.data;
}
