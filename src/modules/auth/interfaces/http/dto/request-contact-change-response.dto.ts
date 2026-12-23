import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { RequestContactChangeResult } from '../../../application/use-cases/request-contact-change/request-contact-change.use-case';

/** Ответ `POST /users/me/contact-change/request` (контракт v1.3, расширен v1.9): 201. */
export const RequestContactChangeResponseSchema = z.object({
  changeToken: z.string(),
  requiresOldChallenge: z.boolean(),
  oldChallengeId: z.string().nullable(),
  newChallengeId: z.string(),
  /** Чем подтверждается новый контакт (ADR-0026): код или звонок. */
  newMethod: z.enum(['otp', 'call']),
  /** Чем подтверждается старый контакт; `null` — второго челленджа нет. */
  oldMethod: z.enum(['otp', 'call']).nullable(),
  /** Номер для звонка по новому контакту (только `newMethod='call'`). */
  newCallTo: z.string().nullable(),
  /** Номер для звонка по старому контакту (только `oldMethod='call'`). */
  oldCallTo: z.string().nullable(),
});

export class RequestContactChangeResponseDto extends createZodDto(
  RequestContactChangeResponseSchema,
) {}

/** Маппер ответа `request` (класс-обёртка, чтобы контракт был в одном месте). */
export function toRequestContactChangeResponse(
  result: RequestContactChangeResult,
): RequestContactChangeResponseDto {
  return {
    changeToken: result.changeToken,
    requiresOldChallenge: result.requiresOldChallenge,
    oldChallengeId: result.oldChallengeId,
    newChallengeId: result.newChallengeId,
    newMethod: result.newMethod,
    oldMethod: result.oldMethod,
    newCallTo: result.newCallTo,
    oldCallTo: result.oldCallTo,
  };
}
