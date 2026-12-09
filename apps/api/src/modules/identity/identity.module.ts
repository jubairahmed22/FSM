import { Global, Module } from '@nestjs/common';
import type { DatabaseHandle } from '@fsm/database';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { AUTH, createAuth } from './auth.js';
import { MeController } from './me.controller.js';

@Global()
@Module({
  providers: [
    {
      provide: AUTH,
      inject: [DATABASE, APP_CONFIG],
      useFactory: (database: DatabaseHandle, config: AppConfig) => createAuth(database.db, config),
    },
  ],
  controllers: [MeController],
  exports: [AUTH],
})
export class IdentityModule {}
