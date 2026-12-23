import { Request } from 'express';

/**
 * IP вызывающего для per-IP лимитов и для провайдеров, которые просят именно
 * адрес пользователя (SMS.ru callcheck: по нему выбирается номер для звонка).
 *
 * Источник — `req.ip`: express вычисляет его с учётом `trust proxy`
 * (`TRUST_PROXY_HOPS`): без доверенного прокси — реальный peer, при
 * `trust proxy = N` — адрес из `x-forwarded-for` по числу доверенных хопов.
 * Напрямую `x-forwarded-for` не читаем: без `trust proxy` заголовок
 * подделывается любым клиентом (ADR-0028, политика IP).
 */
export function resolveClientIp(request: Request): string | null {
  return request.ip ?? null;
}
