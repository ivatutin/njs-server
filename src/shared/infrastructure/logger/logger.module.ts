import { Module } from '@nestjs/common';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { extraLogFields, LogRequestLike, requestLogFields } from './logger.serializers';

/**
 * Логи приложения — pino JSON в stdout (ADR-0028, шаг 1).
 *
 * Политика:
 * - в строке запроса только `method`/`url`/`id` + `userId`, IP — лишь на 4xx–5xx
 *   (`logger.serializers.ts` — там же обоснование и маскирование токенов в пути);
 * - тела запросов, пароли, коды OTP и токены не логируются никогда;
 * - ротация — на уровне docker (`docker-compose.yml`, `x-logging`), потому что приложение
 *   в контейнере и не должно само себе резать stdout.
 */
@Module({
  imports: [
    PinoLoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isProd = config.get<string>('app.nodeEnv') === 'production';
        const level = config.get<string>('app.logLevel') ?? 'info';

        return {
          pinoHttp: {
            level,
            transport: isProd
              ? undefined
              : {
                  target: 'pino-pretty',
                  options: {
                    colorize: true,
                    translateTime: 'HH:MM:ss.l',
                    ignore: 'pid,hostname,req,res,responseTime,reqId',
                    singleLine: true,
                  },
                },
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                // Одноразовый токен подтверждения пароля на опасных операциях.
                'req.headers["x-reauth-token"]',
                'res.headers["set-cookie"]',
              ],
              censor: '[REDACTED]',
            },
            customLogLevel: (_req, res, err) => {
              if (res.statusCode >= 500 || err) return 'error';
              if (res.statusCode >= 400) return 'warn';
              return 'info';
            },
            serializers: {
              // Параметры не аннотируем: типы берём из pino (`IncomingMessage`/`ServerResponse`),
              // а к нашей узкой форме приводим внутри — иначе TS2322 на сборке образа.
              req: (req) => requestLogFields(req as unknown as LogRequestLike),
              res: (res) => ({ statusCode: res.statusCode }),
            },
            customProps: (req, res) =>
              extraLogFields(req as unknown as LogRequestLike, res.statusCode),
          },
        };
      },
    }),
  ],
})
export class AppLoggerModule {}
