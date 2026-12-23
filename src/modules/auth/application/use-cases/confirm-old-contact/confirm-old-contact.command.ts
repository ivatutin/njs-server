/** `POST /users/me/contact-change/verify-old` (контракт v1.10, ADR-0017 ред. 5). */
export class ConfirmOldContactCommand {
  constructor(
    public readonly keycloakId: string,
    public readonly changeToken: string,
    /** Код текущего контакта — нужен только при `oldMethod='otp'`. */
    public readonly oldCode?: string | null,
  ) {}
}
