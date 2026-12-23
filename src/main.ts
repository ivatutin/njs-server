import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { ZodValidationPipe, cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from './app.module';
import { APP_DEFAULTS } from './config/defaults';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  const config = app.get(ConfigService);
  const port = config.get<number>('app.port', APP_DEFAULTS.port);
  const pathPrefix = config.get<string>('app.pathPrefix');

  // Доверенный reverse-proxy (ADR-0028, политика IP): 0 — `req.ip` = реальный peer,
  // N — express берёт адрес из `x-forwarded-for` за N доверенных хопов.
  // До `listen`, иначе настройка не применится к входящим запросам.
  const trustProxyHops = config.get<number>('app.trustProxyHops') ?? 0;
  if (trustProxyHops > 0) {
    app.getHttpAdapter().getInstance().set('trust proxy', trustProxyHops);
  }

  if (pathPrefix) app.setGlobalPrefix(pathPrefix);
  app.useGlobalPipes(new ZodValidationPipe());

  // ---- OpenAPI / Swagger ----
  const swaggerConfig = new DocumentBuilder()
    .setTitle('njs-server API')
    .setDescription(
      'NestJS Modular Monolith (DDD + Hexagonal) with Keycloak auth. ' +
        'See [Developer Guide](https://github.com/ivatutin/njs-server/blob/main/docs/DEVELOPER_GUIDE.md).',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Paste accessToken from /auth/sign-in',
      },
      'bearer',
    )
    .addServer(pathPrefix ? `/${pathPrefix}` : '/')
    .build();
  // cleanupOpenApiDoc turns Zod DTOs into proper OpenAPI schemas
  const document = cleanupOpenApiDoc(SwaggerModule.createDocument(app, swaggerConfig));
  const docsPath = pathPrefix ? `${pathPrefix}/docs` : 'docs';
  SwaggerModule.setup(docsPath, app, document, {
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  await app.listen(port);
  app.get(Logger).log(`App running on http://localhost:${port}/${pathPrefix ?? ''}`);
  app.get(Logger).log(`Swagger UI: http://localhost:${port}/${docsPath}`);
}
bootstrap();
