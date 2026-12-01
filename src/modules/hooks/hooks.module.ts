import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { HooksController } from './controllers/hooks.controller.js';
import { HooksService } from './services/hooks.service.js';

/** Webhooks from couriers and WhatsApp (docs 06 §6.3–6.4). */
@Module({ imports: [IntegrationsModule], controllers: [HooksController], providers: [HooksService] })
export class HooksModule {}
