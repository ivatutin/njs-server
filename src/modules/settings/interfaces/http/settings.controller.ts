import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '@shared/interfaces/http/decorators/public.decorator';
import { GetPublicSettingsUseCase } from '../../application/use-cases/get-public-settings/get-public-settings.use-case';
import { PublicSettingsResponseDto } from './dto/public-settings-response.dto';

/**
 * Публичные настройки приложения (`GET /settings/public`, контракт v1.9).
 *
 * Публичный эндпоинт: экран входа/регистрации ещё не имеет токена, а именно он решает,
 * показывать ли вкладку «Телефон» и переключатель «код / звонок». Отдаёт effective
 * значения, кэшируется на минуту (`Cache-Control`) — смена настройки доезжает до UI
 * с задержкой ≤ 60 с, чего для этих флагов достаточно (ADR-0026).
 */
@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly getPublicSettings: GetPublicSettingsUseCase) {}

  @Public()
  @Get('public')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Public application settings',
    description:
      'Телефонные каналы подтверждения (effective): sms | call, признак доступности телефонной ' +
      'авторизации и канал по умолчанию. Только чтение, без авторизации.',
  })
  @ApiResponse({ status: 200, type: PublicSettingsResponseDto })
  async getPublic(): Promise<PublicSettingsResponseDto> {
    return this.getPublicSettings.execute();
  }
}
