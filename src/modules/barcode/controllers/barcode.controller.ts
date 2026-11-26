import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import { LabelsSchema, type LabelsDto } from '../dto/barcode.dto.js';
import { BarcodeService } from '../services/barcode.service.js';

/**
 * POST /api/v1/barcodes/new      → { barcode }   the next in-house EAN-13
 * POST /api/v1/barcodes/labels   { productIds, kind: unit | carton } → what to print
 */
@Controller('barcodes')
export class BarcodeController {
  constructor(private readonly barcodes: BarcodeService) {}

  @Post('new')
  @HttpCode(200)
  newBarcode(@Ctx() who: AuthUser) {
    return this.barcodes.newBarcode(who);
  }

  @Post('labels')
  @HttpCode(200)
  labels(@Ctx() who: AuthUser, @Body({ schema: LabelsSchema }) dto: LabelsDto) {
    return this.barcodes.labels(who, dto);
  }
}
