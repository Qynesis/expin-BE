import { Module } from '@nestjs/common';
import { AttachmentsController } from './controllers/attachments.controller.js';
import { AttachmentsService } from './services/attachments.service.js';
import { FilesController } from './controllers/files.controller.js';
import { FilesService } from './services/files.service.js';

@Module({
  controllers: [FilesController, AttachmentsController],
  providers: [FilesService, AttachmentsService],
  exports: [AttachmentsService],
})
export class FilesModule {}
