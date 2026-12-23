import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Ответ `GET /settings/public` (контракт v1.9).
 *
 * Только **effective** значения: клиент не должен предлагать канал, включённый в
 * БД, но без провайдера (ADR-0026). `auth: false` — телефонная регистрация и вход
 * недоступны целиком, вкладку «Телефон» надо скрыть.
 */
export const PublicSettingsResponseSchema = z.object({
  phone: z.object({
    sms: z.boolean(),
    call: z.boolean(),
    auth: z.boolean(),
    default: z.enum(['otp', 'call']).nullable(),
  }),
});

export class PublicSettingsResponseDto extends createZodDto(PublicSettingsResponseSchema) {}
