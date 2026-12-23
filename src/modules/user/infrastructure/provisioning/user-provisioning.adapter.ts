import { Injectable, Logger } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { ProvisionedUser, UserProvisioning } from '@shared/application/user-provisioning.interface';
import { User } from '../../domain/entities/user.entity';
import { USER_REPOSITORY, UserRepository } from '../../domain/repositories/user.repository';

/**
 * Реализация shared-порта `USER_PROVISIONING` на данных user-контекста.
 * Auth-контексту нужен `UserDto` в ответе на регистрацию, но владелец данных —
 * user-модуль, поэтому наружу выставлен порт, а не модуль.
 */
@Injectable()
export class UserProvisioningAdapter implements UserProvisioning {
  private readonly logger = new Logger(UserProvisioningAdapter.name);

  constructor(@Inject(USER_REPOSITORY) private readonly userRepo: UserRepository) {}

  async ensureFromIdentity(params: {
    keycloakId: string;
    email?: string | null;
    phone?: string | null;
    phoneVerified?: boolean;
    /** Стабильный логин (ADR-0017 ред.2, путь B) — тот же, что `username` в Keycloak. */
    handle?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  }): Promise<ProvisionedUser> {
    const keycloakShort = params.keycloakId.substring(0, 8);
    const existing = await this.userRepo.findByKeycloakId(params.keycloakId);

    if (existing) {
      const currentEmail = existing.email?.toString() ?? null;
      if (params.email && currentEmail !== params.email) {
        this.logger.warn(
          `Email drift for kc=${keycloakShort}...: "${currentEmail}" -> "${params.email}" ` +
            `(синхронизация контакта — отдельный flow, Phase 4)`,
        );
      }
      return this.toView(existing);
    }

    const user = User.create({
      keycloakId: params.keycloakId,
      email: params.email ?? null,
      phone: params.phone ?? null,
      handle: params.handle ?? null,
      firstName: params.firstName ?? null,
      lastName: params.lastName ?? null,
    });

    // Phone-регистрация приходит уже с подтверждённым номером (Phase 2): помечаем
    // контакт verified — это активирует пользователя без ожидания события.
    if (params.phoneVerified) user.verifyPhone();

    await this.userRepo.save(user);
    this.logger.log(
      `Provisioned local user for kc=${keycloakShort}... (${user.status.getValue()})`,
    );

    return this.toView(user);
  }

  /**
   * Синхронизирует роли shadow-пользователя с ролями из access-токена.
   *
   * Phone-сценарии (регистрация и вход по номеру, ADR-0015) не публикуют
   * `auth.user-signed-in`, поэтому без этого вызова у них остаются пустые роли —
   * фронт не видит ролей реалма, и кабинет уводит не туда.
   * Ошибку не пробрасываем: вход уже состоялся, роли — следствие.
   */
  async syncRoles(params: { keycloakId: string; roles: string[] }): Promise<void> {
    const kcShort = params.keycloakId.substring(0, 8);
    const existing = await this.userRepo.findByKeycloakId(params.keycloakId);

    if (!existing) {
      this.logger.warn(`syncRoles: no shadow user for kc=${kcShort}..., skipped`);
      return;
    }

    const current = [...existing.roles].sort();
    const incoming = [...params.roles].sort();
    const same = current.length === incoming.length && current.every((r, i) => r === incoming[i]);
    if (same) return;

    existing.updateRoles(params.roles);
    await this.userRepo.save(existing);
    this.logger.log(`Roles synced for kc=${kcShort}...: [${params.roles.join(',')}]`);
  }

  private toView(user: User): ProvisionedUser {
    return {
      id: user.id.toString(),
      keycloakId: user.keycloakId,
      email: user.email?.toString() ?? null,
      phone: user.phone.getValue(),
      emailVerified: user.isEmailVerified(),
      phoneVerified: user.isPhoneVerified(),
      firstName: user.firstName,
      lastName: user.lastName,
      roles: user.roles,
      status: user.status.getValue(),
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }
}
