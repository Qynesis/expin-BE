import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { loadEnv } from '../../core/config/env.js';
import { MailDelivery, NodemailerDelivery } from './mail-delivery.js';

/**
 * Provides MailDelivery (nodemailer) everywhere. Only src/modules/email should use it:
 * everything else queues emails through EmailOutboxService.
 */
@Global()
@Module({
  providers: [{ provide: MailDelivery, useFactory: () => new NodemailerDelivery(loadEnv()) }],
  exports: [MailDelivery],
})
export class MailInfraModule implements OnModuleDestroy {
  constructor(@Inject(MailDelivery) private readonly delivery: MailDelivery) {}

  /** Close pooled SMTP connections on shutdown. */
  onModuleDestroy(): void {
    this.delivery.close();
  }
}
