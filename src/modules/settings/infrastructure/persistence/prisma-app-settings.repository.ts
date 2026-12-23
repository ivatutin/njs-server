import { Injectable, Logger } from '@nestjs/common';
import { SettingConflictError } from '@shared/domain/errors/setting-conflict.error';
import { PrismaService } from '@shared/infrastructure/prisma/prisma.service';
import { Prisma } from '../../../../generated/prisma/client';
import {
  AppSettingsRecord,
  AppSettingsRepository,
  UpdateAppSettingParams,
} from '../../domain/ports/app-settings.repository.port';
import { SettingScope } from '../../domain/settings.registry';

/**
 * Кэш чтения настроек. Настройки спрашиваются на каждом телефонном запросе
 * (`/auth/otp/send`, `/auth/phone/call`, вход/регистрация, смена контакта), а
 * меняются админом раз в жизни — поэтому TTL 10 секунд вместо запроса в БД.
 *
 * Кэш — в памяти процесса: приложение живёт в одном контейнере `app`, а при
 * масштабировании TTL и будет механизмом синхронизации между репликами (10 секунд
 * расхождения для «включён ли SMS» допустимы и задокументированы в ADR-0026).
 */
const CACHE_TTL_MS = 10_000;

interface CacheEntry {
  record: AppSettingsRecord | null;
  expiresAt: number;
}

/** Строка `public.app_settings` в терминах Prisma (нужна только здесь). */
interface AppSettingsRow {
  scope: string;
  value: unknown;
  version: number;
  updatedAt: Date;
  updatedBy: string | null;
}

/**
 * Prisma-реализация `APP_SETTINGS_REPOSITORY` (ADR-0026).
 *
 * Запись раздела атомарна: `update … where version = ?` (оптимистичная блокировка
 * без блокировок таблицы) + запись в `settings_audit` в одной транзакции. Если
 * версия не совпала — `409 SettingConflict`, и админка перечитывает раздел вместо
 * тихого перетирания чужой правки.
 */
@Injectable()
export class PrismaAppSettingsRepository implements AppSettingsRepository {
  private readonly logger = new Logger(PrismaAppSettingsRepository.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly prisma: PrismaService) {}

  async get<S extends SettingScope>(scope: S): Promise<AppSettingsRecord<S> | null> {
    const cached = this.cache.get(scope);
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.record as AppSettingsRecord<S> | null;

    const row = await this.prisma.appSettings.findUnique({ where: { scope } });
    const record = row ? this.toRecord(row) : null;
    this.cache.set(scope, { record, expiresAt: now + CACHE_TTL_MS });

    return record as AppSettingsRecord<S> | null;
  }

  async list(): Promise<AppSettingsRecord[]> {
    const rows = await this.prisma.appSettings.findMany({ orderBy: { scope: 'asc' } });
    return rows.map((row) => this.toRecord(row));
  }

  async update(params: UpdateAppSettingParams): Promise<AppSettingsRecord> {
    const value = params.value as Prisma.InputJsonValue;

    const saved = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.appSettings.findUnique({ where: { scope: params.scope } });

      // Раздела ещё нет (свежая БД без сида): создаём только по явному «версия 0».
      if (!existing) {
        if (params.expectedVersion !== 0) throw new SettingConflictError(0);

        const created = await tx.appSettings.create({
          data: { scope: params.scope, value, version: 1, updatedBy: params.actor },
        });
        await tx.settingsAudit.create({
          data: { scope: params.scope, after: value, actor: params.actor },
        });
        return created;
      }

      if (existing.version !== params.expectedVersion) {
        throw new SettingConflictError(existing.version);
      }

      // `updateMany` — единственный способ поставить версию в условие; гонка двух
      // одновременных PATCH разрешается здесь: проигравший получает count = 0.
      const updated = await tx.appSettings.updateMany({
        where: { scope: params.scope, version: params.expectedVersion },
        data: {
          value,
          version: { increment: 1 },
          updatedBy: params.actor,
          updatedAt: new Date(),
        },
      });

      if (updated.count === 0) {
        const current = await tx.appSettings.findUnique({ where: { scope: params.scope } });
        throw new SettingConflictError(current?.version ?? 0);
      }

      const row = await tx.appSettings.findUniqueOrThrow({ where: { scope: params.scope } });
      await tx.settingsAudit.create({
        data: {
          scope: params.scope,
          before: existing.value as Prisma.InputJsonValue,
          after: value,
          actor: params.actor,
        },
      });

      return row;
    });

    this.cache.delete(params.scope);
    this.logger.log(`settings persisted scope=${params.scope} version=${saved.version}`);

    return this.toRecord(saved);
  }

  private toRecord(row: AppSettingsRow): AppSettingsRecord {
    return {
      scope: row.scope as SettingScope,
      value: row.value,
      version: row.version,
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy,
    };
  }
}
