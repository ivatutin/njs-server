/** `POST /users/me/contact-change/verify` (контракт v1.3, расширен v1.9). */
export class VerifyContactChangeCommand {
  constructor(
    public readonly keycloakId: string,
    public readonly changeToken: string,
    /**
     * Код нового контакта. Обязателен только при `newMethod='otp'`; при подтверждении
     * звонком (ADR-0026) не нужен — вместо него проверяется состояние челленджа.
     */
    public readonly newCode?: string | null,
    /** Обязателен, когда `request` вернул `requiresOldChallenge: true` и старый способ — `otp`. */
    public readonly oldCode?: string | null,
  ) {}
}
