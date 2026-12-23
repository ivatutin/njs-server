import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

/** `POST /users/me/contact-change/request` (контракт v1.3, расширен v1.9). */
const RequestContactChangeSchema = z.object({
  /** Что меняем: email или телефон (уходит код на новое значение). */
  channel: z.enum(['email', 'phone']),
  /** Новое значение: нормализуется в user-контексте (email → lowercase, телефон → E.164). */
  newValue: z.string().min(3),
  /**
   * Способ подтверждения нового контакта (ADR-0026). `email` всегда подтверждается кодом;
   * для телефона по умолчанию берётся канал из настроек (`phone.call` → звонок).
   * Выключенный канал → 403 `VerificationChannelDisabled`.
   */
  method: z.enum(['otp', 'call']).optional(),
});

export class RequestContactChangeDto extends createZodDto(RequestContactChangeSchema) {}
