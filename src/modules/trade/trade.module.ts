import { Module } from '@nestjs/common';
import { PurchasingModule } from '../purchasing/purchasing.module.js';
import { TradeController } from './controllers/trade.controller.js';
import { TradeService } from './services/trade.service.js';

/** Imports, exports and customs. */
@Module({
  imports: [PurchasingModule],
  controllers: [TradeController],
  providers: [TradeService],
})
export class TradeModule {}
