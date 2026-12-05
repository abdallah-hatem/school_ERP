import 'reflect-metadata';
// Error tracking starts before anything else loads (docs/ERROR_TRACKING.md).
import './instrument';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, startInternalListener } from './app.setup';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  const port = app.get(ConfigService).getOrThrow<number>('port');
  await app.listen(port);
  Logger.log(`API listening on port ${port}`, 'Bootstrap');
  // The service-key routes (the website's) exist only on this one: never routed, never published.
  if (await startInternalListener(app)) {
    const internal = app.get(ConfigService).getOrThrow<number>('internalPort');
    Logger.log(`Internal listener on port ${internal}`, 'Bootstrap');
  }
}
// eslint-disable-next-line local/no-void-promise -- the entry point: a failed start is an unhandled rejection that ends the process, as it should
void bootstrap();
