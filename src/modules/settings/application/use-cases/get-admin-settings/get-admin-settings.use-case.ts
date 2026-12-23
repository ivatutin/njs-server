import { Injectable } from '@nestjs/common';
import { PhoneVerificationMethod } from '@shared/application/phone-verification-policy.interface';
import { PhoneSettings } from '../../../domain/settings.registry';
import { PhoneVerificationPolicyService } from '../../services/phone-verification-policy.service';

/** Телефонный раздел глазами админа: просили / работает / почему нет. */
export interface AdminPhoneSettings {
  requested: PhoneSettings;
  effective: PhoneSettings;
  /** Причины, по которым `requested` не действует (`sms_provider_not_configured`, …). */
  reasons: string[];
  /** Версия раздела для оптимистичной блокировки в `PATCH`. */
  version: number;
  /** `null` — строки в БД нет, действуют дефолты реестра. */
  updatedAt: string | null;
  updatedBy: string | null;
  /** Канал по умолчанию для UI (производное, чтобы админка не считала сама). */
  default: PhoneVerificationMethod | null;
}

/** Ответ `GET /admin/settings` (контракт v1.9). */
export interface AdminSettingsResult {
  phone: AdminPhoneSettings;
}

/**
 * Админский вид настроек (`GET /admin/settings`, контракт v1.9).
 *
 * Отдаёт и `requested`, и `effective`, и причину расхождения — иначе админ
 * включает SMS, видит «сохранено» и не понимает, почему пользователям кода не
 * приходят. `reasons` — машинные строки, тексты живут в UI.
 */
@Injectable()
export class GetAdminSettingsUseCase {
  constructor(private readonly policy: PhoneVerificationPolicyService) {}

  async execute(): Promise<AdminSettingsResult> {
    const { resolved, record } = await this.policy.resolved();

    return {
      phone: {
        requested: resolved.requested,
        effective: resolved.effective,
        reasons: resolved.reasons,
        version: record?.version ?? 0,
        updatedAt: record?.updatedAt.toISOString() ?? null,
        updatedBy: record?.updatedBy ?? null,
        default: resolved.defaultMethod,
      },
    };
  }
}
