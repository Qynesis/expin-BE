import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { loadEnv } from './core/config/env.js';
import { CoreModule } from './core/core.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { MailInfraModule } from './infra/mail/mail.module.js';
import { BarcodeModule } from './modules/barcode/barcode.module.js';
import { BooksModule } from './modules/books/books.module.js';
import { HomeModule } from './modules/home/home.module.js';
import { InsightsModule } from './modules/insights/insights.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { AuditLogModule } from './modules/audit-log/audit-log.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { CorrectionsModule } from './modules/corrections/corrections.module.js';
import { HooksModule } from './modules/hooks/hooks.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { SamplesModule } from './modules/samples/samples.module.js';
import { ViewsModule } from './modules/views/views.module.js';
import { CompanyModule } from './modules/company/company.module.js';
import { EmailModule } from './modules/email/email.module.js';
import { FinanceModule } from './modules/finance/finance.module.js';
import { PeopleModule } from './modules/people/people.module.js';
import { LogisticsModule } from './modules/logistics/logistics.module.js';
import { TradeModule } from './modules/trade/trade.module.js';
import { FactoryModule } from './modules/factory/factory.module.js';
import { SalesModule } from './modules/sales/sales.module.js';
import { PurchasingModule } from './modules/purchasing/purchasing.module.js';
import { ExpensesModule } from './modules/expenses/expenses.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { PasswordModule } from './modules/password/password.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { RolesModule } from './modules/roles/roles.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { SetupModule } from './modules/setup/setup.module.js';
import { UsersModule } from './modules/users/users.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

// .env must be read before the module list below is built (it runs when this file is imported)
const env = loadEnv();
/** NestJS Observe (traces, logs, metrics) only runs when its key pair is set – no warning otherwise. */
export const OBSERVE_ENABLED = !!(env.OBSERVE_APP_KEY && env.OBSERVE_APP_SECRET);

/**
 * Table of contents of the backend.
 *
 *   core/     runs for every request: config, logs, errors, validation, rate limits
 *   infra/    database, file storage (Cloudinary), password hashing, audit log
 *   common/   small pure helpers: money, dates, phone/email, validation pieces, paging
 *   modules/  one folder per area: <area>.module.ts + controllers/ services/ dto/ domain/
 *
 * A new area = a new folder under src/modules and one line below.
 */
@Module({
  imports: [
    // Traces, logs, metrics and errors to NestJS Observe. Run `npx @nestjs/observe link` to set the keys.
    ...(OBSERVE_ENABLED
      ? [ObserveModule.forRoot({ appKey: env.OBSERVE_APP_KEY!, appSecret: env.OBSERVE_APP_SECRET!, serviceId: 'exin-be' })]
      : []),
    CoreModule,
    MailInfraModule,
    HealthModule,
    SetupModule,
    EmailModule,

    // who you are and what you may do
    AuthModule,
    PasswordModule,
    RolesModule,
    UsersModule,
    CompanyModule,
    BooksModule,
    HomeModule,
    InsightsModule,
    NotificationsModule,
    ViewsModule,
    SamplesModule,
    IntegrationsModule,
    HooksModule,
    AuditLogModule,
    JobsModule,
    CorrectionsModule,
    AssistantModule,
    SettingsModule,

    // business areas
    FilesModule,
    ProductsModule,
    BarcodeModule,
    ExpensesModule,
    PurchasingModule,
    SalesModule,
    FactoryModule,
    TradeModule,
    LogisticsModule,
    PeopleModule,
    FinanceModule,
  ],
})
export class AppModule {}
