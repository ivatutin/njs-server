import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { TokenClaims } from '@shared/domain/token-claims';
import { CurrentUser } from '@shared/interfaces/http/decorators/current-user.decorator';
import { Roles } from '@shared/interfaces/http/decorators/roles.decorator';
import { GetAdminSettingsUseCase } from '../../application/use-cases/get-admin-settings/get-admin-settings.use-case';
import { UpdateSettingCommand } from '../../application/use-cases/update-setting/update-setting.command';
import { UpdateSettingUseCase } from '../../application/use-cases/update-setting/update-setting.use-case';
import { AdminSettingsResponseDto, UpdateSettingDto } from './dto/admin-settings-response.dto';

/**
 * Настройки приложения для админа (`/admin/settings`, контракт v1.9, ADR-0026).
 *
 * `GET` отдаёт `requested` + `effective` + причины расхождения и `version`; `PATCH`
 * пишет раздел целиком с оптимистичной блокировкой. Оба ответа — один и тот же вид:
 * после сохранения UI сразу получает свежую версию и не делает второй запрос.
 *
 * Гейт — realm-роль `admin` (`RolesGuard` уже глобальный): настройки меняют политику
 * входа для всех пользователей, это не «личный кабинет».
 */
@ApiTags('Admin: settings')
@ApiBearerAuth()
@Controller('admin/settings')
@Roles('admin')
export class AdminSettingsController {
  constructor(
    private readonly getAdminSettings: GetAdminSettingsUseCase,
    private readonly updateSetting: UpdateSettingUseCase,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Read application settings',
    description:
      'Телефонные каналы: requested (что просил админ), effective (что работает), reasons ' +
      '(почему расходятся) и version для оптимистичной блокировки.',
  })
  @ApiResponse({ status: 200, type: AdminSettingsResponseDto })
  @ApiResponse({ status: 401, description: 'Unauthorized | InvalidToken' })
  @ApiResponse({ status: 403, description: 'Forbidden — нет роли admin' })
  async get(): Promise<AdminSettingsResponseDto> {
    return this.getAdminSettings.execute();
  }

  @Patch(':scope')
  @ApiOperation({
    summary: 'Update a settings section',
    description:
      'Меняет раздел целиком (`value`). 422 SettingInvalid — значение не прошло схему или инвариант ' +
      '(например, канал включён без провайдера); 409 SettingConflict — раздел изменили в другой сессии.',
  })
  @ApiResponse({ status: 200, type: AdminSettingsResponseDto })
  @ApiResponse({ status: 401, description: 'Unauthorized | InvalidToken' })
  @ApiResponse({ status: 403, description: 'Forbidden — нет роли admin' })
  @ApiResponse({ status: 409, description: 'SettingConflict (details.currentVersion)' })
  @ApiResponse({ status: 422, description: 'SettingInvalid (details.reason)' })
  async patch(
    @CurrentUser() user: TokenClaims,
    @Param('scope') scope: string,
    @Body() dto: UpdateSettingDto,
  ): Promise<AdminSettingsResponseDto> {
    await this.updateSetting.execute(
      new UpdateSettingCommand(scope, dto.value, dto.version, user.sub),
    );
    return this.getAdminSettings.execute();
  }
}
