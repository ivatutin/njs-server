import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VERIFICATION_TOKEN_CONSUMER } from '@shared/application/verification-token-consumer.interface';
import { OTP_CHALLENGES } from '@shared/application/otp-challenges.interface';
import { PhoneCallRefresher } from './application/services/phone-call-refresher.service';
import { OtpChallengesAdapter } from './application/services/otp-challenges.adapter';
import { GetPhoneCallStatusUseCase } from './application/use-cases/get-phone-call-status/get-phone-call-status.use-case';
import { RefreshPhoneCallStatusUseCase } from './application/use-cases/refresh-phone-call-status/refresh-phone-call-status.use-case';
import { SendOtpUseCase } from './application/use-cases/send-otp/send-otp.use-case';
import { StartPhoneCallUseCase } from './application/use-cases/start-phone-call/start-phone-call.use-case';
import { VerifyOtpUseCase } from './application/use-cases/verify-otp/verify-otp.use-case';
import { OTP_CHALLENGE_STORE } from './domain/ports/otp-challenge-store.port';
import { OTP_HASHER } from './domain/ports/otp-hasher.port';
import { OTP_RATE_LIMITER } from './domain/ports/otp-rate-limiter.port';
import { PHONE_CALL_PROVIDER, PhoneCallProvider } from './domain/ports/phone-call-provider.port';
import { SMS_SENDER, SmsSender } from './domain/ports/sms-sender.port';
import { EMAIL_SENDER, EmailSender } from './domain/ports/email-sender.port';
import { CONTACT_CHANGE_NOTIFIER } from '@shared/application/contact-change-notifier.interface';
import { ContactChangeNotifierAdapter } from './application/services/contact-change-notifier.adapter';
import { VERIFICATION_TOKEN_ISSUER } from './domain/ports/verification-token.port';
import { ConsolePhoneCallProvider } from './infrastructure/call/console-phone-call.provider';
import { SmsRuCallcheckProvider } from './infrastructure/call/smsru-callcheck.provider';
import { Argon2OtpHasher } from './infrastructure/hashing/argon2-otp.hasher';
import { RedisOtpChallengeStore } from './infrastructure/persistence/redis-otp-challenge.store';
import { RedisOtpRateLimiter } from './infrastructure/rate-limit/redis-otp.rate-limiter';
import { ConsoleSmsSender } from './infrastructure/sms/console-sms.sender';
import { SmsRuSmsSender } from './infrastructure/sms/smsru-sms.sender';
import { ConsoleEmailSender } from './infrastructure/email/console-email.sender';
import { DashaMailEmailSender } from './infrastructure/email/dashamail-email.sender';
import { OtpVerificationTokenConsumer } from './infrastructure/tokens/otp-verification-token.consumer';
import { RedisVerificationTokenIssuer } from './infrastructure/tokens/redis-verification-token.issuer';
import { OtpController } from './interfaces/http/otp.controller';
import { PhoneCallController } from './interfaces/http/phone-call.controller';
import { SmsruCallbackController } from './interfaces/http/smsru-callback.controller';

/**
 * OTP-контекст (Phase 0 auth-suite) + звонковый канал верификации (Phase 2.5, ADR-0014).
 *
 * Провайдеры — только порты домена; конкретика (Redis, argon2id, dev-SMS, SMS.ru
 * callcheck) подставляется здесь, поэтому замена SMS-провайдера, звонкового
 * провайдера или хранилища не затрагивает application-слой.
 *
 * Оба канала делят челлендж-стор и один `verificationToken`: старт в любом канале
 * вытесняет предыдущий челлендж на `(target, purpose)` (кросс-канальное вытеснение).
 *
 * `CONTACT_LOOKUP` приходит из user-модуля через shared-порт — импорта модулей нет.
 * Наружу отдаётся ровно один токен — `VERIFICATION_TOKEN_CONSUMER`: auth-контекст
 * (Phase 2/4) проверяет предъявленный `verificationToken` через shared-порт, а не
 * импортом модуля. Поэтому модуль помечен `@Global`.
 */
@Global()
@Module({
  controllers: [OtpController, PhoneCallController, SmsruCallbackController],
  providers: [
    SendOtpUseCase,
    VerifyOtpUseCase,
    StartPhoneCallUseCase,
    GetPhoneCallStatusUseCase,
    RefreshPhoneCallStatusUseCase,
    PhoneCallRefresher,
    { provide: OTP_CHALLENGE_STORE, useClass: RedisOtpChallengeStore },
    { provide: OTP_HASHER, useClass: Argon2OtpHasher },
    { provide: OTP_RATE_LIMITER, useClass: RedisOtpRateLimiter },
    { provide: VERIFICATION_TOKEN_ISSUER, useClass: RedisVerificationTokenIssuer },
    // Shared-порт для других контекстов: предъявить verificationToken (Phase 2/4)
    { provide: VERIFICATION_TOKEN_CONSUMER, useClass: OtpVerificationTokenConsumer },
    // Shared-порт для внутренних сценариев (смена контакта): старт челленджа + проверка по (target, purpose)
    OtpChallengesAdapter,
    { provide: OTP_CHALLENGES, useExisting: OtpChallengesAdapter },
    // Уведомления о смене контакта (ADR-0017 §6): те же SMS/email-каналы, best-effort
    ContactChangeNotifierAdapter,
    { provide: CONTACT_CHANGE_NOTIFIER, useExisting: ContactChangeNotifierAdapter },
    // SMS: боевой SMS.ru при SMSRU_SMS_ENABLED + SMSRU_API_ID, иначе dev-лог (в проде — отказ, ADR-0026)
    SmsRuSmsSender,
    ConsoleSmsSender,
    {
      provide: SMS_SENDER,
      inject: [ConfigService, SmsRuSmsSender, ConsoleSmsSender],
      useFactory: (
        config: ConfigService,
        smsru: SmsRuSmsSender,
        dev: ConsoleSmsSender,
      ): SmsSender =>
        config.get<boolean>('smsru.smsEnabled') && (config.get<string>('smsru.apiId') ?? '') !== ''
          ? smsru
          : dev,
    },
    // Звонковый канал: боевой SMS.ru callcheck либо dev-заглушка (fail-closed в проде)
    SmsRuCallcheckProvider,
    ConsolePhoneCallProvider,
    {
      provide: PHONE_CALL_PROVIDER,
      inject: [ConfigService, SmsRuCallcheckProvider, ConsolePhoneCallProvider],
      useFactory: (
        config: ConfigService,
        smsru: SmsRuCallcheckProvider,
        dev: ConsolePhoneCallProvider,
      ): PhoneCallProvider => (config.get<boolean>('smsru.callcheckEnabled') ? smsru : dev),
    },
    // Email-канал (ADR-0019): боевой DashaMail HTTP API либо dev-лог; в проде без ключа — отказ (503)
    ConsoleEmailSender,
    DashaMailEmailSender,
    {
      provide: EMAIL_SENDER,
      inject: [ConfigService, DashaMailEmailSender, ConsoleEmailSender],
      useFactory: (
        config: ConfigService,
        dashamail: DashaMailEmailSender,
        dev: ConsoleEmailSender,
      ): EmailSender => (config.get<string>('dashamail.apiKey') ? dashamail : dev),
    },
  ],
  exports: [VERIFICATION_TOKEN_CONSUMER, OTP_CHALLENGES, CONTACT_CHANGE_NOTIFIER],
})
export class OtpModule {}
