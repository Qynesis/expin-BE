import { Global, Module } from '@nestjs/common';
import { BooksController } from './books.controller.js';
import { BooksRestoreService } from './books-restore.service.js';
import { BooksService } from './books.service.js';

/**
 * The books in the app's shape, built from the tables (books.service.ts). Global: any module's
 * read-only views (insights, dashboard, warehouse log …) inject BooksService without importing this.
 */
@Global()
@Module({
  controllers: [BooksController],
  providers: [BooksService, BooksRestoreService],
  exports: [BooksService],
})
export class BooksModule {}
