import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { buildCorsOrigin } from './common/cors-origin';
import {
  BULK_CHUNK_BODY_LIMIT,
  getUploadLimits,
} from './modules/designs/bulk/upload-limits';
import { StoreDomainsService } from './modules/stores/store-domains.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const configService = app.get(ConfigService);
  const port = configService.get<number>('PORT') ?? 3000;
  const domains = app.get(StoreDomainsService);

  // Límite ampliado: las imágenes de diseño llegan como data URI (base64).
  // Se deriva de DESIGN_MAX_FILE_MB (ver upload-limits.ts).
  const { json, raw, urlencoded } = await import('express');
  const { jsonBodyLimit } = getUploadLimits();
  // Partes binarias del zip de la carga masiva (antes que el parser JSON).
  app.use(
    '/api/design-imports',
    raw({ type: 'application/octet-stream', limit: BULK_CHUNK_BODY_LIMIT }),
  );
  app.use(json({ limit: jsonBodyLimit }));
  app.use(urlencoded({ limit: jsonBodyLimit, extended: true }));

  // CORS para permitir que el frontend (admin) consuma la API.
  // CORS_ORIGIN admite una lista separada por comas; por defecto, Vite dev.
  // Además se aceptan los subdominios de las tiendas (*.STORES_BASE_DOMAIN).
  const corsOrigin = configService.get<string>('CORS_ORIGIN');
  const allowedOrigins = corsOrigin
    ? corsOrigin.split(',').map((o) => o.trim())
    : ['http://localhost:5173'];
  app.enableCors({
    origin: buildCorsOrigin(
      allowedOrigins,
      configService.get<string>('STORES_BASE_DOMAIN'),
      (host) => domains.isActiveHost(host),
    ),
    credentials: true,
  });

  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // elimina propiedades no declaradas en el DTO
      forbidNonWhitelisted: true, // error si llegan propiedades extra
      transform: true, // convierte payloads a instancias de los DTO
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  await app.listen(port);
  console.log(`Aplicación corriendo en: http://localhost:${port}/api`);
}
bootstrap();
