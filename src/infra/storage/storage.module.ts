import { Global, Module } from '@nestjs/common';
import { loadEnv } from '../../core/config/env.js';
import { CloudinaryFileStore } from './cloudinary-file-store.js';
import { FileStore } from './file-store.js';
import { LocalFileStore } from './local-file-store.js';

/** Provides FileStore: Cloudinary in production, the local disk in development (STORAGE_DRIVER). */
@Global()
@Module({
  providers: [
    {
      provide: FileStore,
      useFactory: (): FileStore => {
        const env = loadEnv();
        if (env.STORAGE_DRIVER === 'local') return new LocalFileStore(env.STORAGE_LOCAL_DIR);
        return new CloudinaryFileStore({
          cloudName: env.CLOUDINARY_CLOUD_NAME!,
          apiKey: env.CLOUDINARY_API_KEY!,
          apiSecret: env.CLOUDINARY_API_SECRET!,
          folder: env.CLOUDINARY_FOLDER,
        });
      },
    },
  ],
  exports: [FileStore],
})
export class StorageModule {}
