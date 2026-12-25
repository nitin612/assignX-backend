import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { SocketIoAdapter } from './common/adapters/socket-io.adapter';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  // rawBody keeps the exact request bytes, required to verify webhook HMAC signatures (PAY-08).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  const configService = app.get(ConfigService);
  const port = configService.get<number>('port', 3000);
  const apiPrefix = configService.get<string>('api.prefix', 'api/v1');
  const corsOrigins = configService.get<string[]>('cors.origins', ['http://localhost:3000']);
  const swaggerEnabled = configService.get<boolean>('swagger.enabled', false);
  const nodeEnv = configService.get<string>('nodeEnv', 'development');

  // Trust N reverse-proxy hops so req.ip (and therefore rate limiting) is the real client IP.
  const trustProxy = configService.get<number>('trustProxy', 0);
  if (trustProxy > 0) {
    app.set('trust proxy', trustProxy);
  }

  // Global prefix
  app.setGlobalPrefix(apiPrefix);

  // Security headers
  app.use(helmet());

  // Reads the task-drafts key cookie (ax_draft). CORS below already allows credentials
  // only for the configured origins, so the browser sends it.
  app.use(cookieParser());

  // CORS
  app.enableCors({
    origin: corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  // Socket.IO (chat real-time transport) with the same CORS origins
  app.useWebSocketAdapter(new SocketIoAdapter(app, corsOrigins));

  // AD-19: the public uploads folder is switched off, because anyone with a link could open a
  // client's file. Needs `import * as path from 'path';` if it is ever switched on again.
  // app.useStaticAssets(path.join(process.cwd(), 'uploads'), {
  //   prefix: '/uploads/',
  // });

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Global exception filter
  app.useGlobalFilters(new GlobalExceptionFilter());

  // Global logging interceptor
  app.useGlobalInterceptors(new LoggingInterceptor());

  // Request body size limit
  // Express default is 100kb which is sensible; adjust if needed

  // Swagger documentation
  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('AssignX API')
      .setDescription('AssignX & Dolancer backend API documentation')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup(`${apiPrefix}/docs`, app, document);
    logger.log(`Swagger documentation available at /${apiPrefix}/docs`);
  }

  // Graceful shutdown
  app.enableShutdownHooks();

  await app.listen(port);
  logger.log(`Application running on port ${port} [${nodeEnv}]`);
  logger.log(`API prefix: /${apiPrefix}`);
}

bootstrap();
