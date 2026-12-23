import { registerAs } from '@nestjs/config';

export default registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV,
  port: parseInt(process.env.APP_PORT || '3000', 10),
  pathPrefix: process.env.APP_PATH_PREFIX,
  logLevel: process.env.LOG_LEVEL ?? 'info',
  /**
   * Доверенный reverse-proxy (ADR-0028): 0 — `req.ip` = реальный peer;
   * N — express берёт клиентский адрес из `x-forwarded-for` за N доверенных хопов.
   */
  trustProxyHops: parseInt(process.env.TRUST_PROXY_HOPS || '0', 10),
}));
