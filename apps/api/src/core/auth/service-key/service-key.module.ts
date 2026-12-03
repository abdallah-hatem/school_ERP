import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config';
import { PublicServiceKeyGuard, ServiceKeyGuard } from './service-key.guard';
import {
  SERVICE_KEY_PEER,
  SERVICE_KEYS,
  socketPeer,
  type ServiceKeysByCaller,
} from './service-key.tokens';

/** The service keys from config and the two guards that check them (registered in AppModule). */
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
    PublicServiceKeyGuard,
  ],
  exports: [SERVICE_KEYS, SERVICE_KEY_PEER, ServiceKeyGuard, PublicServiceKeyGuard],
})
export class ServiceKeyModule {}
