import { Controller, Delete, Get, Post } from '@nestjs/common';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { SamplesService } from '../services/samples.service.js';

/**
 * Sample data to try the screens with (never counts anywhere, never moves stock).
 *
 * GET    /api/v1/samples               { deliveries, sampleBills, sampleParcels }
 * POST   /api/v1/samples/deliveries    deliveries edit: SMP-1…6 with deliveries and returns (409 if loaded)
 * DELETE /api/v1/samples/deliveries    deliveries edit: remove every sample bill, delivery, return and the sample dealer
 * POST   /api/v1/samples/parcels       courier edit: 14 sample parcels; courier test mode on
 * (DELETE /api/v1/parcels/test removes the sample parcels)
 */
@Controller('samples')
export class SamplesController {
  constructor(private readonly samples: SamplesService) {}

  @Get() status(@Ctx() w: AuthUser) {
    return this.samples.status(w);
  }
  @Post('deliveries') loadDeliveries(@Ctx() w: AuthUser) {
    return this.samples.loadDeliveries(w);
  }
  @Delete('deliveries') removeDeliveries(@Ctx() w: AuthUser) {
    return this.samples.removeDeliveries(w);
  }
  @Post('parcels') loadParcels(@Ctx() w: AuthUser) {
    return this.samples.loadParcels(w);
  }
}
