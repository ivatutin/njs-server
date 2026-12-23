/**
 * Единый источник значений по умолчанию (Nest-free). Значения — фактические,
 * менять только осознанно: на них опираются env-validation, именованные
 * config-объекты и тесты.
 */

export const APP_DEFAULTS = {
  /** Порт HTTP: совпадает с `.env.example` и `docker-compose.yml` шаблона. */
  port: 3001,
  pathPrefix: '',
  logLevel: 'info',
  /**
   * Доверенный reverse-proxy (ADR-0028): 0 — `req.ip` = реальный peer;
   * N — express берёт клиентский адрес из `x-forwarded-for` за N доверенных хопов.
   */
  trustProxyHops: 0,
} as const;

export const CONTACT_DRIFT_DEFAULTS = {
  enabled: true,
  healEnabled: true,
  intervalSeconds: 1800,
} as const;
