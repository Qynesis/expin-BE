import { Module } from '@nestjs/common';
import { PurchasingModule } from '../purchasing/purchasing.module.js';
import { FactoryController } from './controllers/factory.controller.js';
import { FactoryService } from './services/factory.service.js';

/** Factories, estimates, orders, lots, bills, payments, materials; workshop production. */
@Module({
  imports: [PurchasingModule],
  controllers: [FactoryController],
  providers: [FactoryService],
})
export class FactoryModule {}
