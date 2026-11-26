import { Global, Module } from '@nestjs/common';
import { EmailsController } from './controllers/emails.controller.js';
import { EmailOutboxService } from './services/email-outbox.service.js';
import { EmailSenderService } from './services/email-sender.service.js';
import { EmailTestService } from './services/email-test.service.js';

/**
 * Email: templates (domain/), the outbox other modules queue into (EmailOutboxService),
 * the background sender (EmailSenderService) and the admin's log/test/retry routes.
 * Global so any module can queue an email without importing this one.
 */
@Global()
@Module({
  controllers: [EmailsController],
  providers: [EmailOutboxService, EmailSenderService, EmailTestService],
  exports: [EmailOutboxService, EmailSenderService],
})
export class EmailModule {}
