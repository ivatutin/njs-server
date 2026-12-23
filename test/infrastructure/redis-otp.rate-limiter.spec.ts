import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import {
  OTP_COOLDOWN_SECONDS,
  OTP_MAX_PER_IP_PER_HOUR,
  OTP_MAX_PER_TARGET_PER_HOUR,
} from '../../src/modules/otp/domain/otp-policy';
import { RedisOtpRateLimiter } from '../../src/modules/otp/infrastructure/rate-limit/redis-otp.rate-limiter';

/**
 * Лимитер после поправки ADR-0011 (27.10.2026):
 * - 5/час на target (было 3);
 * - отказ **не** расходует квоту (проверка идёт до инкремента — внутри Lua-скрипта);
 * - успешное подтверждение сбрасывает часовую квоту target.
 */
function fakeRedis(options: {
  cooldownAcquired?: boolean;
  evalResult?: [number, number, number];
  ttl?: number;
} = {}) {
  const set = jest.fn(async () => (options.cooldownAcquired === false ? null : 'OK'));
  const ttl = jest.fn(async () => options.ttl ?? 42);
  const evalFn = jest.fn(async () => options.evalResult ?? [1, 0, 0]);
  const del = jest.fn(async () => 1);

  return {
    redis: { set, ttl, eval: evalFn, del } as unknown as Redis,
    set,
    ttl,
    eval: evalFn,
    del,
  };
}

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const TARGET = '+79991234567';

describe('RedisOtpRateLimiter (ADR-0011, поправка 27.10.2026)', () => {
  it('политика: 5 отправок в час на номер и 10 на IP, cooldown 60 с', () => {
    expect(OTP_MAX_PER_TARGET_PER_HOUR).toBe(5);
    expect(OTP_MAX_PER_IP_PER_HOUR).toBe(10);
    expect(OTP_COOLDOWN_SECONDS).toBe(60);
  });

  it('отказ по cooldown: возвращает остаток окна и не трогает квоты', async () => {
    const fake = fakeRedis({ cooldownAcquired: false, ttl: 17 });
    const limiter = new RedisOtpRateLimiter(fake.redis);

    const decision = await limiter.consume({ target: TARGET, ip: '10.0.0.1' });

    expect(decision).toEqual({ allowed: false, retryAfterSeconds: 17 });
    expect(fake.eval).not.toHaveBeenCalled();
  });

  it('пропускает и расходует обе квоты одной атомарной операцией', async () => {
    const fake = fakeRedis({ evalResult: [1, 0, 0] });
    const limiter = new RedisOtpRateLimiter(fake.redis);

    const decision = await limiter.consume({ target: TARGET, ip: '10.0.0.1' });

    expect(decision).toEqual({ allowed: true });
    const [script, numKeys, key1, key2, maxTarget, maxIp, ttlSeconds] = fake.eval.mock.calls[0] as unknown[];
    expect(String(script)).toContain('INCR');
    expect(numKeys).toBe(2);
    expect(key1).toBe(`otp:rl:target:${digest(TARGET)}`);
    expect(key2).toBe('otp:rl:ip:10.0.0.1');
    expect(maxTarget).toBe('5');
    expect(maxIp).toBe('10');
    expect(ttlSeconds).toBe('3600');
  });

  it('отказ по квоте номера: возвращает остаток окна номера', async () => {
    const fake = fakeRedis({ evalResult: [0, 1, 1799] });
    const limiter = new RedisOtpRateLimiter(fake.redis);

    await expect(limiter.consume({ target: TARGET, ip: '10.0.0.1' })).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 1799,
    });
  });

  it('отказ по квоте IP: возвращает остаток окна IP', async () => {
    const fake = fakeRedis({ evalResult: [0, 2, 3000] });
    const limiter = new RedisOtpRateLimiter(fake.redis);

    await expect(limiter.consume({ target: TARGET, ip: '10.0.0.1' })).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 3000,
    });
  });

  it('без IP использует скрипт только со счётчиком номера', async () => {
    const fake = fakeRedis({ evalResult: [1, 0, 0] });
    const limiter = new RedisOtpRateLimiter(fake.redis);

    await limiter.consume({ target: TARGET });

    const [, numKeys, key, maxTarget] = fake.eval.mock.calls[0] as unknown[];
    expect(numKeys).toBe(1);
    expect(key).toBe(`otp:rl:target:${digest(TARGET)}`);
    expect(maxTarget).toBe('5');
  });

  it('reset удаляет только часовую квоту номера, cooldown остаётся', async () => {
    const fake = fakeRedis();
    const limiter = new RedisOtpRateLimiter(fake.redis);

    await limiter.reset(TARGET);

    expect(fake.del).toHaveBeenCalledWith(`otp:rl:target:${digest(TARGET)}`);
    expect(fake.set).not.toHaveBeenCalled();
  });
});
