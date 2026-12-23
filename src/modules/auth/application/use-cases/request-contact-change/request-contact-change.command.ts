import { ContactVerificationMethod } from '../../../domain/ports/change-token-store.port';

/** `POST /users/me/contact-change/request` (контракт v1.3, расширен v1.9). */
export class RequestContactChangeCommand {
  constructor(
    public readonly keycloakId: string,
    public readonly channel: 'email' | 'phone',
    public readonly newValue: string,
    public readonly ip?: string | null,
    /**
     * Предпочтительный способ подтверждения **нового** контакта (ADR-0026).
     * Для `email` игнорируется (всегда код письмом); для телефона по умолчанию
     * берётся из настроек приложения (`phone.call` → звонок, иначе код).
     */
    public readonly method?: ContactVerificationMethod,
  ) {}
}
