import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const PhoneSettingsSchema = z.object({
  requested: z.object({ sms: z.boolean(), call: z.boolean() }),
  effective: z.object({ sms: z.boolean(), call: z.boolean() }),
  reasons: z.array(z.string()),
  version: z.number().int(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().nullable(),
  default: z.enum(['otp', 'call']).nullable(),
});

/**
 * Ответ `GET /admin/settings` и `PATCH /admin/settings/:scope` (контракт v1.9).
 *
 * `requested` — что просил админ, `effective` — что работает, `reasons` — почему
 * расходится (`sms_provider_not_configured`, …). Без этого админка показывала бы
 * «сохранено», а пользователи не получали бы кодов (ADR-0026).
 */
export const AdminSettingsResponseSchema = z.object({ phone: PhoneSettingsSchema });

export class AdminSettingsResponseDto extends createZodDto(AdminSettingsResponseSchema) {}

/**
 * Тело `PATCH /admin/settings/:scope`.
 *
 * `value` — весь раздел целиком (ключи не мержатся: раздел меняется атомарно), форма
 * проверяется реестром схем на бэкенде → `422 SettingInvalid` с машинной причиной.
 * `version` — версия, которую видел админ: несовпадение → `409 SettingConflict`.
 */
export const UpdateSettingSchema = z.object({
  value: z.record(z.string(), z.unknown()),
  version: z.number().int().nonnegative(),
});

export class UpdateSettingDto extends createZodDto(UpdateSettingSchema) {}
