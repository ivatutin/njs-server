/**
 * Общие парсеры env-значений (Nest-free). Семантика:
 * - пустая строка/пробелы = «не задано» → дефолт (для чисел — не 0);
 * - числа: только целые; положительные/неотрицательные — по смыслу переменной;
 * - мусор → дефолт (Zod-валидация при старте приложения остаётся строгой и решает,
 *   можно ли вообще стартовать с таким env).
 */

export function envTrimmed(value: string | undefined): string | undefined {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? undefined : trimmed;
}

export function envString(value: string | undefined, fallback: string): string {
  return envTrimmed(value) ?? fallback;
}

export function envNumber(value: string | undefined, fallback: number): number {
  const trimmed = envTrimmed(value);
  if (trimmed === undefined) return fallback;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function envInt(
  value: string | undefined,
  fallback: number,
  options: { min: number },
): number {
  const trimmed = envTrimmed(value);
  if (trimmed === undefined) return fallback;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= options.min ? parsed : fallback;
}

export function envPositiveInt(value: string | undefined, fallback: number): number {
  return envInt(value, fallback, { min: 1 });
}

export function envNonNegativeInt(value: string | undefined, fallback: number): number {
  return envInt(value, fallback, { min: 0 });
}
