import { registerAs } from '@nestjs/config';
import { APP_DEFAULTS } from './defaults';
import { envNonNegativeInt, envPositiveInt, envString } from './env-parsers';

export default registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV,
  port: envPositiveInt(process.env.APP_PORT, APP_DEFAULTS.port),
  pathPrefix: envString(process.env.APP_PATH_PREFIX, APP_DEFAULTS.pathPrefix),
  logLevel: envString(process.env.LOG_LEVEL, APP_DEFAULTS.logLevel),
  /**
   * Доверенный reverse-proxy (ADR-0028): 0 — `req.ip` = реальный peer;
   * N — express берёт клиентский адрес из `x-forwarded-for` за N доверенных хопов.
   */
  trustProxyHops: envNonNegativeInt(process.env.TRUST_PROXY_HOPS, APP_DEFAULTS.trustProxyHops),
}));
