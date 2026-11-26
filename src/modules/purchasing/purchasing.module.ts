import { Module } from '@nestjs/common';
import { PurchasesController } from './controllers/purchases.controller.js';
import { SuppliersController } from './controllers/suppliers.controller.js';
import { WarehouseController } from './controllers/warehouse.controller.js';
import { PurchasingService } from './services/purchasing.service.js';
import { SitesService } from './services/sites.service.js';

/** Buying and the warehouse: suppliers, bills, payments, receiving, sites, transfers. */
@Module({
  controllers: [SuppliersController, PurchasesController, WarehouseController],
  providers: [PurchasingService, SitesService],
  exports: [SitesService],
})
export class PurchasingModule {}
