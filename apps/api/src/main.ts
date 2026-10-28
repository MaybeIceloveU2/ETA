import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { runMigrations } from './db/migrate.js';

async function bootstrap() {
  // In Docker we migrate on startup; locally you run `npm run db:migrate` yourself.
  if (process.env.RUN_MIGRATIONS === 'true' && process.env.DATABASE_URL) {
    await runMigrations(process.env.DATABASE_URL);
    Logger.log('Database migrations applied', 'Bootstrap');
  }

  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableCors();
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}`, 'Bootstrap');
}

await bootstrap();
