/**
 * Низкоуровневые проверки кодов Prisma-ошибок (15.12.2026): общий примитив для
 * модульных error-мапперов, без привязки к доменным ошибкам конкретного контекста
 * (`mapPrismaError` из `modules/user` в другие модули не тянем).
 */
export function isPrismaErrorCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === code;
}

/** `P2002` — нарушение уникального индекса (гонка на email/phone/выражении). */
export function isUniqueViolation(err: unknown): boolean {
  return isPrismaErrorCode(err, 'P2002');
}
