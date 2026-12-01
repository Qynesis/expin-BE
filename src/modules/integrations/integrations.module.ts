import { Module } from '@nestjs/common';
import { IntegrationsController } from './controllers/integrations.controller.js';
import { CourierService } from './services/courier.service.js';
import { IntegrationKeysService } from './services/integration-keys.service.js';
import { MessagingService } from './services/messaging.service.js';

/** Courier booking and tracking, WhatsApp and SMS sending, and their encrypted keys. */
@Module({ controllers: [IntegrationsController], providers: [IntegrationKeysService, CourierService, MessagingService], exports: [CourierService, MessagingService] })
export class IntegrationsModule {}
