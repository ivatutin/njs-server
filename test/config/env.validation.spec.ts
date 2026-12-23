import { validate } from '../../src/config/env.validation';

const BASE_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/app?schema=public',
  KEYCLOAK_URL: 'http://localhost:8088',
  KEYCLOAK_REALM: 'app',
  KEYCLOAK_CLIENT_ID: 'app-backend',
  KEYCLOAK_CLIENT_SECRET: 'secret',
};

describe('validate: APP_PORT', () => {
  it('дефолт 3001 — единый порт шаблона (defaults.ts)', () => {
    expect(validate({ ...BASE_ENV }).APP_PORT).toBe(3001);
  });

  it('явное значение сохраняется', () => {
    expect(validate({ ...BASE_ENV, APP_PORT: '3200' }).APP_PORT).toBe(3200);
  });
});

describe('validate: TRUST_PROXY_HOPS', () => {
  it('дефолт 0: без доверенного прокси `req.ip` = реальный peer', () => {
    expect(validate({ ...BASE_ENV }).TRUST_PROXY_HOPS).toBe(0);
  });

  it('явное число доверенных хопов сохраняется', () => {
    expect(validate({ ...BASE_ENV, TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(validate({ ...BASE_ENV, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(2);
  });

  it('мусор — ошибка валидации при старте', () => {
    expect(() => validate({ ...BASE_ENV, TRUST_PROXY_HOPS: 'many' })).toThrow(
      /Environment validation failed/,
    );
  });

  it('отрицательное — ошибка валидации', () => {
    expect(() => validate({ ...BASE_ENV, TRUST_PROXY_HOPS: '-1' })).toThrow(
      /Environment validation failed/,
    );
  });
});
