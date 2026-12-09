import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { ObjectStorage, STORAGE } from './storage.js';

@Injectable()
class StorageLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.storage.createBucket) return;
    try {
      await this.storage.ensureBucket(this.config.webOrigin);
    } catch {
      // Storage is optional for most of the app locally; uploads report the problem when used.
    }
  }

  onApplicationShutdown() {
    this.storage.destroy();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: STORAGE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new ObjectStorage(config.storage),
    },
    StorageLifecycle,
  ],
  exports: [STORAGE],
})
export class StorageModule {}
