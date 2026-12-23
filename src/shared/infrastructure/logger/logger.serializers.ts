/**
 * Поля лога запроса (ADR-0028, шаг 1 логирования, 28.10.2026).
 *
 * Зачем вынесено из `logger.module.ts` в чистые функции: правила «что попадает в лог»
 * — часть политики (PII, аудит), их надо тестировать, а не проверять глазами в проде.
 *
 * Три правила:
 * 1. **Секреты в URL не логируются.** Одноразовые токены ходят в пути
 *    (`/users/me/contact-change/<token>/status`), и без маскирования они попадали бы
 *    в docker-логи навсегда.
 * 2. **Субъект в логе — `userId`** (`sub` из токена). Без него нельзя ответить на вопрос
 *    «что происходило с этим пользователем»: остаются только URL и статус.
 * 3. **IP пишем только на ошибках (4xx–5xx).** IP — персональные данные, а нужен
 *    он ровно там: разбор неудачных входов, переборов, отказов.
 */

/** Длина сегмента пути, с которой считаем его токеном, а не идентификатором. */
const SECRET_SEGMENT_MIN_LENGTH = 30;

/** UUID — это идентификатор, его логируем как есть (challengeId и пр.). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Токены у нас base64url/hex: длинный сегмент без «человеческих» разделителей. */
const SECRET_SEGMENT_RE = new RegExp(`^[A-Za-z0-9_-]{${SECRET_SEGMENT_MIN_LENGTH},}$`);

export interface LogRequestLike {
  method?: string;
  url?: string;
  /** `req.id` из pino-http — корелляция всех строк одного запроса. */
  id?: string | number;
  /** Кладёт `JwtAuthGuard` на время запроса; до аутентификации отсутствует. */
  user?: { sub?: string } | null;
  /**
   * `req.ip` из express: реальный peer по умолчанию; за доверенным прокси —
   * адрес из `x-forwarded-for`, если включён `trust proxy` (`TRUST_PROXY_HOPS`).
   */
  ip?: string;
  socket?: { remoteAddress?: string };
  headers?: Record<string, string | string[] | undefined>;
}

/** Путь без секретов и без query (в query тоже бывают токены — не логируем вовсе). */
export function sanitizeUrl(url: string): string {
  const [rawPath, rawQuery] = url.split('?');
  const path = (rawPath ?? '')
    .split('/')
    .map((segment) =>
      segment.length >= SECRET_SEGMENT_MIN_LENGTH &&
      SECRET_SEGMENT_RE.test(segment) &&
      !UUID_RE.test(segment)
        ? '[REDACTED]'
        : segment,
    )
    .join('/');

  return rawQuery === undefined ? path : `${path}?[REDACTED]`;
}

/**
 * Клиентский IP. Источник — `req.ip`, который express вычисляет с учётом
 * настройки `trust proxy` (`TRUST_PROXY_HOPS`): без доверенного прокси это
 * реальный peer, при `trust proxy = N` — адрес из `x-forwarded-for` по числу
 * доверенных хопов. Напрямую `x-forwarded-for` не читаем: без `trust proxy`
 * заголовок подделывается клиентом.
 */
export function clientIp(req: LogRequestLike): string | undefined {
  return req.ip || req.socket?.remoteAddress || undefined;
}

/** Сериализатор `req`: минимум полей, никаких заголовков и тел. */
export function requestLogFields(req: LogRequestLike): Record<string, unknown> {
  return {
    method: req.method,
    url: req.url ? sanitizeUrl(req.url) : req.url,
    id: req.id,
  };
}

/**
 * Дополнительные поля строки запроса: `userId` всегда (если аутентифицирован),
 * `ip` — только для 4xx/5xx.
 */
export function extraLogFields(req: LogRequestLike, statusCode: number): Record<string, unknown> {
  const fields: Record<string, unknown> = {};

  const userId = req.user?.sub;
  if (userId) fields.userId = userId;

  if (statusCode >= 400) {
    const ip = clientIp(req);
    if (ip) fields.ip = ip;
  }

  return fields;
}
