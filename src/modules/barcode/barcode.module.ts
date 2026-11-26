import { Module } from '@nestjs/common';
import { BarcodeController } from './controllers/barcode.controller.js';
import { BarcodeService } from './services/barcode.service.js';
import { ScanController } from './controllers/scan.controller.js';
import { ScanService } from './services/scan.service.js';

@Module({
  controllers: [ScanController, BarcodeController],
  providers: [ScanService, BarcodeService],
})
export class BarcodeModule {}
