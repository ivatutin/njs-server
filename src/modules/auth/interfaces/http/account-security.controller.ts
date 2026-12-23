import { Body, Controller, Get, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { TokenClaims } from '@shared/domain/token-claims';
import { CurrentUser } from '@shared/interfaces/http/decorators/current-user.decorator';
import { resolveClientIp } from '@shared/interfaces/http/client-ip';
import { ChangePasswordCommand } from '../../application/use-cases/change-password/change-password.command';
import { ChangePasswordUseCase } from '../../application/use-cases/change-password/change-password.use-case';
import { SetPasswordCommand } from '../../application/use-cases/set-password/set-password.command';
import { SetPasswordUseCase } from '../../application/use-cases/set-password/set-password.use-case';
import { ChangePasswordDto } from './dto/change-password.dto';
import { SetPasswordDto } from './dto/set-password.dto';
import { ReauthTokenGuard } from './guards/reauth-token.guard';
import { applyRetryAfterHeader } from './retry-after';
import { CancelContactChangeCommand } from '../../application/use-cases/cancel-contact-change/cancel-contact-change.command';
import { CancelContactChangeUseCase } from '../../application/use-cases/cancel-contact-change/cancel-contact-change.use-case';
import { LogoutAllCommand } from '../../application/use-cases/logout-all/logout-all.command';
import { LogoutAllUseCase } from '../../application/use-cases/logout-all/logout-all.use-case';
import { RequestContactChangeCommand } from '../../application/use-cases/request-contact-change/request-contact-change.command';
import { RequestContactChangeUseCase } from '../../application/use-cases/request-contact-change/request-contact-change.use-case';
import { VerifyContactChangeCommand } from '../../application/use-cases/verify-contact-change/verify-contact-change.command';
import { VerifyContactChangeUseCase } from '../../application/use-cases/verify-contact-change/verify-contact-change.use-case';
import { GetContactChangeStatusCommand } from '../../application/use-cases/get-contact-change-status/get-contact-change-status.command';
import { GetContactChangeStatusUseCase } from '../../application/use-cases/get-contact-change-status/get-contact-change-status.use-case';
import { ConfirmOldContactCommand } from '../../application/use-cases/confirm-old-contact/confirm-old-contact.command';
import { ConfirmOldContactUseCase } from '../../application/use-cases/confirm-old-contact/confirm-old-contact.use-case';
import { ResendContactChangeCommand } from '../../application/use-cases/resend-contact-change/resend-contact-change.command';
import { ResendContactChangeUseCase } from '../../application/use-cases/resend-contact-change/resend-contact-change.use-case';
import { CancelContactChangeDto } from './dto/cancel-contact-change.dto';
import {
  ConfirmOldContactDto,
  ConfirmOldContactResponseDto,
  ContactChangeStatusResponseDto,
  ResendContactChangeDto,
  ResendContactChangeResponseDto,
} from './dto/contact-change-status-response.dto';
import { RequestContactChangeDto } from './dto/request-contact-change.dto';
import {
  RequestContactChangeResponseDto,
  toRequestContactChangeResponse,
} from './dto/request-contact-change-response.dto';
import { UserDto } from './dto/user.dto';
import { VerifyContactChangeDto } from './dto/verify-contact-change.dto';
import { AuthHttpMapper } from './mappers/auth-http.mapper';

/**
 * Self-service операции над **своим** аккаунтом (Phase 4).
 *
 * Живут в auth-контексте, потому что работают с Keycloak-паролем и одноразовыми
 * токенами (`verificationToken`, `X-Reauth-Token`), а путь `/users/me/...` задан
 * контрактом. Пользователь всегда берётся из access-токена, поэтому RBAC здесь
 * не нужен, а `:id` в путях не участвует — подменить аккаунт нечем.
 */
@ApiTags('Account security')
@ApiBearerAuth()
@Controller('users/me')
export class AccountSecurityController {
  constructor(
    private readonly setPasswordUC: SetPasswordUseCase,
    private readonly changePasswordUC: ChangePasswordUseCase,
    private readonly requestContactChangeUC: RequestContactChangeUseCase,
    private readonly verifyContactChangeUC: VerifyContactChangeUseCase,
    private readonly cancelContactChangeUC: CancelContactChangeUseCase,
    private readonly getContactChangeStatusUC: GetContactChangeStatusUseCase,
    private readonly confirmOldContactUC: ConfirmOldContactUseCase,
    private readonly resendContactChangeUC: ResendContactChangeUseCase,
    private readonly logoutAllUC: LogoutAllUseCase,
  ) {}

  @Post('set-password')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Set own password',
    description:
      'For passwordless users (phone sign-up): sets the Keycloak password after the contact is confirmed. ' +
      'The verificationToken must have purpose=set-password and belong to the caller’s own contact.',
  })
  @ApiResponse({ status: 204, description: 'No Content' })
  @ApiResponse({ status: 401, description: 'InvalidToken' })
  @ApiResponse({
    status: 422,
    description: 'VerificationTokenInvalid | VerificationTokenExpired | PasswordPolicyViolation',
  })
  async setPassword(@CurrentUser() user: TokenClaims, @Body() dto: SetPasswordDto): Promise<void> {
    await this.setPasswordUC.execute(
      new SetPasswordCommand(user.sub, dto.verificationToken, dto.newPassword),
    );
  }

  @Post('password')
  @HttpCode(204)
  @UseGuards(ReauthTokenGuard)
  @ApiHeader({
    name: 'X-Reauth-Token',
    required: true,
    description: 'Одноразовый токен из POST /auth/reauth (живёт ~5 минут, расходуется здесь)',
  })
  @ApiOperation({
    summary: 'Change own password',
    description:
      'Requires a fresh reauth token (X-Reauth-Token) for the same user: password change is a sensitive operation. ' +
      'Passwordless users (phone sign-up) use POST /users/me/set-password instead — they have nothing to re-enter.',
  })
  @ApiResponse({ status: 204, description: 'No Content' })
  @ApiResponse({ status: 401, description: 'InvalidToken | ReauthTokenInvalid' })
  @ApiResponse({
    status: 422,
    description: 'ReauthTokenExpired | PasswordPolicyViolation',
  })
  async changePassword(
    @CurrentUser() user: TokenClaims,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.changePasswordUC.execute(new ChangePasswordCommand(user.sub, dto.newPassword));
  }

  @Post('contact-change/request')
  @HttpCode(201)
  @UseGuards(ReauthTokenGuard)
  @ApiHeader({
    name: 'X-Reauth-Token',
    required: true,
    description: 'Одноразовый токен из POST /auth/reauth — смена контакта защищённой операции',
  })
  @ApiOperation({
    summary: 'Request own contact change',
    description:
      'Starts the email/phone change: sends a code to the new contact and (when required) to the old one. ' +
      'A repeated request while a change is active answers 422 ContactChangeAlreadyPending — the front ends ' +
      'that flow with POST /users/me/contact-change/cancel and starts over.',
  })
  @ApiResponse({ status: 201, type: RequestContactChangeResponseDto })
  @ApiResponse({ status: 404, description: 'UserNotFound' })
  @ApiResponse({ status: 409, description: 'ContactAlreadyExists' })
  @ApiResponse({
    status: 422,
    description: 'ContactChangeAlreadyPending | OtpRateLimited | InvalidContacts | OtpRateLimited',
  })
  async requestContactChange(
    @CurrentUser() user: TokenClaims,
    @Body() dto: RequestContactChangeDto,
    @Req() request: Request,
  ): Promise<RequestContactChangeResponseDto> {
    const result = await this.requestContactChangeUC.execute(
      new RequestContactChangeCommand(
        user.sub,
        dto.channel,
        dto.newValue,
        resolveClientIp(request),
        dto.method,
      ),
    );
    return toRequestContactChangeResponse(result);
  }

  @Get('contact-change/:changeToken/status')
  @ApiOperation({
    summary: 'Poll own contact change status',
    description:
      'Состояние смены контакта (контракт v1.9, ADR-0026). Нужно там, где подтверждение идёт ' +
      'обратным звонком: `code` в `newStatus`/`oldStatus` означает «ждём ввод кода, поллинг не нужен», ' +
      '`none` — второго подтверждения нет. Чужой/просроченный токен отвечает 422 ChangeTokenExpired.',
  })
  @ApiResponse({ status: 200, type: ContactChangeStatusResponseDto })
  @ApiResponse({ status: 401, description: 'InvalidToken' })
  @ApiResponse({ status: 422, description: 'ChangeTokenExpired' })
  async contactChangeStatus(
    @CurrentUser() user: TokenClaims,
    @Param('changeToken') changeToken: string,
  ): Promise<ContactChangeStatusResponseDto> {
    return this.getContactChangeStatusUC.execute(
      new GetContactChangeStatusCommand(user.sub, changeToken),
    );
  }

  @Post('contact-change/verify-old')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm the current contact (step 1 of the change wizard)',
    description:
      'Шаг 1 мастера (контракт v1.10, ADR-0017 ред. 5): подтверждает **текущий** контакт — ' +
      'кодом (`oldMethod=otp`) или проверкой звонка у провайдера (`oldMethod=call`, тело без кода). ' +
      'Идемпотентно. Пока звонок не зафиксирован — 422 CallVerificationPending (details.retryAfter); ' +
      'без этого шага финальный verify отвечает 422 OldContactNotVerified.',
  })
  @ApiResponse({ status: 200, type: ConfirmOldContactResponseDto })
  @ApiResponse({ status: 401, description: 'InvalidToken' })
  @ApiResponse({
    status: 422,
    description:
      'ChangeTokenExpired | CallVerificationPending | OtpInvalid | OtpExpired | OtpTooManyAttempts',
  })
  async confirmOldContact(
    @CurrentUser() user: TokenClaims,
    @Body() dto: ConfirmOldContactDto,
  ): Promise<ConfirmOldContactResponseDto> {
    return this.confirmOldContactUC.execute(
      new ConfirmOldContactCommand(user.sub, dto.changeToken, dto.oldCode ?? null),
    );
  }

  @Post('contact-change/resend')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reissue the new-contact confirmation (step 2 of the change wizard)',
    description:
      'Перевыпуск подтверждения **нового** контакта (контракт v1.10): код письмом/SMS либо новый ' +
      'звонок — по способу, сохранённому в смене. Текущий контакт не трогается: шаг 1 уже пройден. ' +
      'Действуют обычные лимиты OTP (422 OtpRateLimited с details.retryAfter).',
  })
  @ApiResponse({ status: 200, type: ResendContactChangeResponseDto })
  @ApiResponse({ status: 401, description: 'InvalidToken' })
  @ApiResponse({ status: 422, description: 'ChangeTokenExpired | OtpRateLimited' })
  async resendContactChange(
    @CurrentUser() user: TokenClaims,
    @Body() dto: ResendContactChangeDto,
    @Req() request: Request,
  ): Promise<ResendContactChangeResponseDto> {
    return this.resendContactChangeUC.execute(
      new ResendContactChangeCommand(user.sub, dto.changeToken, resolveClientIp(request)),
    );
  }

  @Post('contact-change/verify')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Verify own contact change',
    description:
      'Verifies the codes and applies the change: access is revoked first (ADR-0018), then the shadow DB ' +
      'and Keycloak are updated. 200 means the change is applied (the client must sign in again); ' +
      '409 means the contact was taken meanwhile; 503 means nothing was applied and a retry is allowed ' +
      '(see the Retry-After header).',
  })
  @ApiResponse({ status: 200, type: UserDto })
  @ApiResponse({ status: 401, description: 'InvalidToken' })
  @ApiResponse({ status: 409, description: 'ContactAlreadyExists' })
  @ApiResponse({
    status: 422,
    description: 'ChangeTokenExpired | OtpInvalid | OtpExpired | OtpTooManyAttempts',
  })
  @ApiResponse({
    status: 503,
    description: 'Keycloak/инфраструктура недоступна — ничего не применено, повтор разрешён',
    headers: {
      'Retry-After': {
        description: 'Сколько секунд подождать перед повтором',
        schema: { type: 'integer' },
      },
    },
  })
  async verifyContactChange(
    @CurrentUser() user: TokenClaims,
    @Body() dto: VerifyContactChangeDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UserDto> {
    try {
      const result = await this.verifyContactChangeUC.execute(
        new VerifyContactChangeCommand(user.sub, dto.changeToken, dto.newCode, dto.oldCode ?? null),
      );
      return AuthHttpMapper.toUserDto(result.user);
    } catch (err) {
      // B2-1 + batch-4 п.3: 503 означает «ничего не применено (или повтор уже бессмысленен)»,
      // заголовок ставится на **любом** 503 этого эндпоинта — см. `applyRetryAfterHeader`.
      applyRetryAfterHeader(err, res);
      throw err;
    }
  }

  @Post('contact-change/cancel')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Cancel own contact change',
    description:
      'Frees the active change (ADR-0017 §5) — the front uses it to re-issue codes: ' +
      'cancel, then POST /users/me/contact-change/request again.',
  })
  @ApiResponse({ status: 204, description: 'No Content' })
  @ApiResponse({ status: 422, description: 'ChangeTokenExpired' })
  async cancelContactChange(
    @CurrentUser() user: TokenClaims,
    @Body() dto: CancelContactChangeDto,
  ): Promise<void> {
    await this.cancelContactChangeUC.execute(
      new CancelContactChangeCommand(user.sub, dto.changeToken),
    );
  }

  @Post('logout-all')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Sign out on all devices',
    description:
      'Kills every Keycloak session of the caller and revokes already issued access tokens (sub marker, ADR-0018). ' +
      'The current access token dies as well: 204 means "signed out everywhere, including this device" — the client ' +
      'must drop its tokens and go to sign-in. No X-Reauth-Token is required: the operation cannot take over the ' +
      'account, while requiring reauth would dead-end passwordless users. Idempotent; 503 means nothing was revoked.',
  })
  @ApiResponse({ status: 204, description: 'No Content' })
  @ApiResponse({ status: 401, description: 'InvalidToken' })
  @ApiResponse({
    status: 503,
    description: 'Keycloak/инфраструктура недоступна — сессии не погашены, повтор безопасен',
  })
  async logoutAll(@CurrentUser() user: TokenClaims): Promise<void> {
    await this.logoutAllUC.execute(new LogoutAllCommand(user.sub));
  }
}
