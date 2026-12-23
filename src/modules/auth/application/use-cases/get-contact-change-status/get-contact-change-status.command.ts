/** `GET /users/me/contact-change/:changeToken/status` (контракт v1.9). */
export class GetContactChangeStatusCommand {
  constructor(
    public readonly keycloakId: string,
    public readonly changeToken: string,
  ) {}
}
