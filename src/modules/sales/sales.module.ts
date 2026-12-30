import { PurchasingModule } from '../purchasing/purchasing.module.js';
import { Module } from '@nestjs/common';
import { DealersController } from './controllers/dealers.controller.js';
import { DeliveryController } from './controllers/delivery.controller.js';
import { InvoicesController } from './controllers/invoices.controller.js';
import { DealersService } from './services/dealers.service.js';
import { DeliveryService } from './services/delivery.service.js';
import { InvoicesService } from './services/invoices.service.js';

/** Selling: dealers and dues, estimates, bills, collections, delivery and returns. */
@Module({
  imports: [PurchasingModule],
  controllers: [DealersController, InvoicesController, DeliveryController],
  providers: [DealersService, InvoicesService, DeliveryService],
  exports: [DealersService, DeliveryService],
})
export class SalesModule {}
