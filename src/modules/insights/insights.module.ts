import { Module } from '@nestjs/common';
import { InsightsController } from './controllers/insights.controller.js';
import { InsightsService } from './services/insights.service.js';

/** Business insights: products, dealers, cash, suppliers, trade, the To do list and the sales forecast. */
@Module({ controllers: [InsightsController], providers: [InsightsService] })
export class InsightsModule {}
