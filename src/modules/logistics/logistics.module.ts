import { Module } from '@nestjs/common';
import { LogisticsController } from './controllers/logistics.controller.js';
import { LogisticsService } from './services/logistics.service.js';

/** Transport (vehicles, trips, costs), courier parcels and the message log. */
@Module({ controllers: [LogisticsController], providers: [LogisticsService] })
export class LogisticsModule {}
