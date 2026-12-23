/** `POST /users/me/contact-change/resend` (контракт v1.10, ADR-0017 ред. 5). */
export class ResendContactChangeCommand {
  constructor(
    public readonly keycloakId: string,
    public readonly changeToken: string,
    public readonly ip?: string | null,
  ) {}
}
