import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config';
import { ServiceKeyGuard } from './service-key.guard';
import {
  SERVICE_KEY_PEER,
  SERVICE_KEYS,
  socketPeer,
  type ServiceKeysByCaller,
} from './service-key.tokens';

/** The service keys from config and the guard that checks them (registered in AppModule). */
@Module({
  providers: [
    {
      provide: SERVICE_KEYS,
      inject: [ConfigService],
      useFactory: (config: ConfigService): ServiceKeysByCaller =>
        config.getOrThrow<AppConfig['serviceKeys']>('serviceKeys'),
    },
    { provide: SERVICE_KEY_PEER, useValue: socketPeer },
    ServiceKeyGuard,
  ],
  exports: [SERVICE_KEYS, SERVICE_KEY_PEER, ServiceKeyGuard],
})
export class ServiceKeyModule {}
