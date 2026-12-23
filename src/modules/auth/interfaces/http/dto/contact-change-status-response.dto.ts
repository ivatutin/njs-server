import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Ответ `GET /users/me/contact-change/:changeToken/status` (контракт v1.9, расширен v1.10).
 *
 * `newStatus`/`oldStatus` объединяют два разных смысла, и это намеренно:
 * `code` — подтверждение ждёт ввода кода (поллинг не нужен), `none` — второго
 * подтверждения нет, остальные значения — состояние звонкового челленджа.
 */
export const ContactChangeStatusResponseSchema = z.object({
  channel: z.enum(['email', 'phone']),
  newMethod: z.enum(['otp', 'call']),
  oldMethod: z.enum(['otp', 'call']).nullable(),
  requiresOldChallenge: z.boolean(),
  newStatus: z.enum(['code', 'none', 'pending', 'verified', 'expired', 'failed']),
  oldStatus: z.enum(['code', 'none', 'pending', 'verified', 'expired', 'failed']),
  changeStatus: z.enum(['pending', 'applied', 'failed']),
  /** v1.10: шаг 1 мастера пройден (текущий контакт подтверждён). */
  oldVerified: z.boolean(),
  /** v1.10: новый контакт подтверждён (для кода всегда `false` — подтверждает `verify`). */
  newVerified: z.boolean(),
  /** v1.10: маскированные контакты для текстов шагов. */
  newTargetMasked: z.string(),
  oldTargetMasked: z.string().nullable(),
  /** v1.10: номера для звонка (если способ — `call`). */
  newCallTo: z.string().nullable(),
  oldCallTo: z.string().nullable(),
  /** v1.10: срок смены (ISO). */
  expiresAt: z.string().nullable(),
});

export class ContactChangeStatusResponseDto extends createZodDto(
  ContactChangeStatusResponseSchema,
) {}

/** `POST /users/me/contact-change/verify-old` (контракт v1.10). */
export const ConfirmOldContactSchema = z.object({
  changeToken: z.string().min(1),
  /** Нужен только при `oldMethod='otp'`; для звонка подтверждение приходит от провайдера. */
  oldCode: z.string().min(1).optional(),
});

export class ConfirmOldContactDto extends createZodDto(ConfirmOldContactSchema) {}

export const ConfirmOldContactResponseSchema = z.object({
  oldVerified: z.literal(true),
  /** `true` — шаг уже был пройден ранее (идемпотентный повтор). */
  alreadyVerified: z.boolean(),
});

export class ConfirmOldContactResponseDto extends createZodDto(ConfirmOldContactResponseSchema) {}

/** `POST /users/me/contact-change/resend` (контракт v1.10). */
export const ResendContactChangeSchema = z.object({
  changeToken: z.string().min(1),
});

export class ResendContactChangeDto extends createZodDto(ResendContactChangeSchema) {}

export const ResendContactChangeResponseSchema = z.object({
  newChallengeId: z.string().min(1),
  newMethod: z.enum(['otp', 'call']),
  newCallTo: z.string().nullable(),
  expiresAt: z.string(),
});

export class ResendContactChangeResponseDto extends createZodDto(
  ResendContactChangeResponseSchema,
) {}
