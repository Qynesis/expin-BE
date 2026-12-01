import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { ProductsModule } from '../products/products.module.js';
import { JobsController } from './jobs.controller.js';
import { JobsService } from './jobs.service.js';

@Module({
  imports: [AuthModule, IntegrationsModule, ProductsModule],
  controllers: [JobsController],
  providers: [JobsService],
})
export class JobsModule {}
