import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '@shared/infrastructure/redis/redis.constants';
import { OtpRateLimitDecision, OtpRateLimiter } from '../../domain/ports/otp-rate-limiter.port';
import {
  OTP_COOLDOWN_SECONDS,
  OTP_MAX_PER_IP_PER_HOUR,
  OTP_MAX_PER_TARGET_PER_HOUR,
} from '../../domain/otp-policy';

const HOUR_SECONDS = 3600;

/**
 * Атомарная проверка и расход квоты: **сначала смотрим, потом инкрементим**.
 *
 * Прежняя версия делала `INCR` и затем сравнивала с максимумом — из-за этого
 * отказанная попытка тоже расходовала квоту: пользователь, который ошибся номером
 * и повторил несколько раз, «набирал» счётчик до предела и был заблокирован
 * до конца часа без шанса восстановиться (найдено на приёмке 27.10.2026).
 *
 * Теперь отказ не меняет счётчики: квота тратится только на реальные отправки.
 * Скрипт нужен, чтобы проверка и инкремент были одной операцией — иначе два
 * параллельных запроса могли бы проскочить лимит.
 */
const CONSUME_WITH_IP = `
local target = tonumber(redis.call('GET', KEYS[1]) or '0')
if target >= tonumber(ARGV[1]) then
  local ttl = redis.call('TTL', KEYS[1])
  return {0, 1, ttl > 0 and ttl or 1}
end
local ip = tonumber(redis.call('GET', KEYS[2]) or '0')
if ip >= tonumber(ARGV[2]) then
  local ttl = redis.call('TTL', KEYS[2])
  return {0, 2, ttl > 0 and ttl or 1}
end
local t = redis.call('INCR', KEYS[1])
if t == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3])) end
local i = redis.call('INCR', KEYS[2])
if i == 1 then redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3])) end
return {1, 0, 0}
`;

/** Без IP (юнит-тесты, доверенные вызовы) — только счётчик target. */
const CONSUME_TARGET_ONLY = `
local target = tonumber(redis.call('GET', KEYS[1]) or '0')
if target >= tonumber(ARGV[1]) then
  local ttl = redis.call('TTL', KEYS[1])
  return {0, 1, ttl > 0 and ttl or 1}
end
local t = redis.call('INCR', KEYS[1])
if t == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2])) end
return {1, 0, 0}
`;

/** Ответ скрипта: `[allowed(0|1), deniedBy(0=нет,1=target,2=ip), retryAfterSeconds]`. */
type ConsumeResult = [number, number, number];

/**
 * Лимиты отправки на счётчиках Redis: cooldown 60 c на target, 5/час на target,
 * 10/час на IP (ADR-0011, поправка 27.10.2026).
 *
 * Cooldown «сгорает» даже если сработал более общий лимит — это осознанно:
 * так повторные попытки не долбят хранилище чаще, чем раз в минуту.
 */
@Injectable()
export class RedisOtpRateLimiter implements OtpRateLimiter {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async consume(params: { target: string; ip?: string | null }): Promise<OtpRateLimitDecision> {
    const targetHash = this.digest(params.target);

    const cooldownKey = `otp:rl:cooldown:${targetHash}`;
    const acquired = await this.redis.set(cooldownKey, '1', 'EX', OTP_COOLDOWN_SECONDS, 'NX');
    if (acquired === null) {
      return { allowed: false, retryAfterSeconds: await this.ttl(cooldownKey) };
    }

    const targetKey = `otp:rl:target:${targetHash}`;
    const result = params.ip
      ? await this.evalConsume(
          CONSUME_WITH_IP,
          [targetKey, `otp:rl:ip:${params.ip}`],
          [OTP_MAX_PER_TARGET_PER_HOUR, OTP_MAX_PER_IP_PER_HOUR, HOUR_SECONDS],
        )
      : await this.evalConsume(
          CONSUME_TARGET_ONLY,
          [targetKey],
          [OTP_MAX_PER_TARGET_PER_HOUR, HOUR_SECONDS],
        );

    // `result = [allowed, deniedBy, retryAfterSeconds]`; `deniedBy` нужен только для диагностики.
    if (!result[0]) return { allowed: false, retryAfterSeconds: result[2] };

    return { allowed: true };
  }

  /**
   * Сброс часовой квоты target после успешного подтверждения (ADR-0011).
   * Cooldown не трогаем: он держит частоту обращений к провайдеру.
   */
  async reset(target: string): Promise<void> {
    await this.redis.del(this.targetKey(target));
  }

  private async evalConsume(
    script: string,
    keys: string[],
    args: number[],
  ): Promise<ConsumeResult> {
    const raw = (await this.redis.eval(
      script,
      keys.length,
      ...keys,
      ...args.map(String),
    )) as unknown as [number | string, number | string, number | string];

    return [Number(raw[0]), Number(raw[1]), Number(raw[2])];
  }

  private targetKey(target: string): string {
    return `otp:rl:target:${this.digest(target)}`;
  }

  private async ttl(key: string): Promise<number> {
    const ttl = await this.redis.ttl(key);
    return ttl > 0 ? ttl : 1;
  }

  private digest(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
