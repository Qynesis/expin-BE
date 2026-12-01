import { Module } from '@nestjs/common';
import { ViewsController } from './controllers/views.controller.js';
import { ViewsService } from './services/views.service.js';

/** Read-only screens computed from the books: warehouse, products, transport, trade, reports, people. */
@Module({ controllers: [ViewsController], providers: [ViewsService] })
export class ViewsModule {}
