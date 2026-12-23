/** `PATCH /admin/settings/:scope` (контракт v1.9). */
export class UpdateSettingCommand {
  constructor(
    /** Раздел из пути; валидируется реестром (неизвестный → `422 SettingInvalid`). */
    public readonly scope: string,
    /** Новое значение раздела целиком (ключи не мержатся: раздел меняется атомарно). */
    public readonly value: unknown,
    /** Версия, которую видел админ (0 — раздела в БД ещё нет). */
    public readonly expectedVersion: number,
    /** `sub` админа для аудита. */
    public readonly actor: string | null,
  ) {}
}
