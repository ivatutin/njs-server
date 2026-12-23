import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

/** `POST /users/me/contact-change/verify` (контракт v1.3, расширен v1.9). */
const VerifyContactChangeSchema = z.object({
  changeToken: z.string().min(1),
  /**
   * Код нового контакта. Обязателен только при `newMethod='otp'`; при подтверждении
   * звонком (ADR-0026) не нужен — состояние проверяется поллингом статуса.
   */
  newCode: z.string().min(1).optional(),
  /** Обязателен, когда `request` вернул `requiresOldChallenge: true` и старый способ — `otp`. */
  oldCode: z.string().min(1).optional(),
});

export class VerifyContactChangeDto extends createZodDto(VerifyContactChangeSchema) {}
