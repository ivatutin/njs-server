import { SettingScope } from '../settings.registry';

export const APP_SETTINGS_REPOSITORY = Symbol('APP_SETTINGS_REPOSITORY');

/** Строка раздела настроек как она лежит в БД (значение ещё не провалидировано схемой). */
export interface AppSettingsRecord<S extends SettingScope = SettingScope> {
  scope: S;
  value: unknown;
  version: number;
  updatedAt: Date;
  updatedBy: string | null;
}

export interface UpdateAppSettingParams {
  scope: SettingScope;
  /** Новое значение целиком (раздел меняется атомарно, не по ключам). */
  value: unknown;
  /** Версия, которую видел админ: несовпадение → `SettingConflictError` (409). */
  expectedVersion: number;
  /** `sub` админа для аудита; `null` — системное изменение. */
  actor: string | null;
}

/**
 * Хранилище настроек (ADR-0026).
 *
 * Чтение идёт через кэш с коротким TTL (настройки спрашиваются на каждом запросе
 * OTP/входа), запись — в транзакции: `update … where version = ?` + запись в
 * `settings_audit`, поэтому «кто включил SMS» всегда восстанавливается.
 */
export interface AppSettingsRepository {
  /** Раздел или `null`, если строки нет (тогда вызывающий берёт дефолты реестра). */
  get<S extends SettingScope>(scope: S): Promise<AppSettingsRecord<S> | null>;

  /** Все разделы без кэша (админка должна видеть свежее состояние). */
  list(): Promise<AppSettingsRecord[]>;

  /**
   * Атомарная запись раздела.
   *
   * @throws SettingConflictError — `expectedVersion` не совпал с текущим;
   *         `expectedVersion = 0` означает «строки ещё нет» и создаёт её.
   */
  update(params: UpdateAppSettingParams): Promise<AppSettingsRecord>;
}
