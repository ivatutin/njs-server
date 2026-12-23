import { registerAs } from '@nestjs/config';
import { CONTACT_DRIFT_DEFAULTS } from './defaults';
import { envPositiveInt } from './env-parsers';

/**
 * Drift-детектор контактов shadow ↔ Keycloak (ADR-0017 §3): именованный конфиг вместо
 * чтения верхнеуровневых env прямо в сервисе. Значения те же: включён, heal включён,
 * интервал 1800 с.
 */
export default registerAs('contactDrift', () => ({
  enabled: process.env.CONTACT_DRIFT_DETECTOR_ENABLED !== 'false',
  healEnabled: process.env.CONTACT_DRIFT_HEAL_ENABLED !== 'false',
  intervalSeconds: envPositiveInt(
    process.env.CONTACT_DRIFT_DETECTOR_INTERVAL_SECONDS,
    CONTACT_DRIFT_DEFAULTS.intervalSeconds,
  ),
}));
