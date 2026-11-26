import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import {
  CostListQuery, MessageListQuery, MessageSchema, ParcelListQuery, ParcelSchema, ParcelStatusSchema, StatsQuery, TransportCostSchema, TripListQuery, TripSchema,
  TripStatusSchema, VehicleListQuery, VehicleSchema,
  type CostListQueryDto, type MessageDto, type MessageListQueryDto, type ParcelDto, type ParcelListQueryDto, type ParcelStatusDto, type StatsQueryDto,
  type TransportCostDto, type TripDto, type TripListQueryDto, type TripStatusDto, type VehicleDto, type VehicleListQueryDto,
} from '../dto/logistics.dto.js';
import { LogisticsService } from '../services/logistics.service.js';

/**
 * Transport (docs 04 §4.9), courier parcels and the message log. Screens: transport, courier, messages.
 *
 * GET  /api/v1/vehicles ?archived&q · POST /api/v1/vehicles · PUT /api/v1/vehicles/:id · POST /:id/archive · /:id/restore
 * GET  /api/v1/vehicles/:id/stats ?from&to          trips, km, cost, cost per km, cost by kind
 * GET  /api/v1/transport/alerts                      papers expiring in 30 days, services due
 * GET  /api/v1/trips ?status&vehicleId&dealerId&from&to · POST /api/v1/trips (TR-n, costs → expenses) · PUT /api/v1/trips/:id
 * POST /api/v1/trips/:id/status                     { status: planned | on_the_way | done | cancelled, date, receivedBy?, deliveryNote? }
 * GET  /api/v1/transport/costs ?vehicleId&tripId&kind&from&to · POST /api/v1/transport/costs
 * GET  /api/v1/parcels ?status&provider&dealerId&test · POST /api/v1/parcels · PUT /api/v1/parcels/:id
 * POST /api/v1/parcels/:id/status { status, date } · DELETE /api/v1/parcels/test   (remove sample parcels)
 * GET  /api/v1/messages ?channel&kind&dealerId&from&to · POST /api/v1/messages   (log a message sent)
 */
@Controller()
export class LogisticsController {
  constructor(private readonly svc: LogisticsService) {}

  @Get('vehicles')
  vehicles(@Ctx() who: AuthUser, @Query({ schema: VehicleListQuery }) q: VehicleListQueryDto) {
    return this.svc.vehicles(who, q);
  }

  @Post('vehicles')
  createVehicle(@Ctx() who: AuthUser, @Body({ schema: VehicleSchema }) dto: VehicleDto) {
    return this.svc.saveVehicle(who, dto);
  }

  @Put('vehicles/:id')
  updateVehicle(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: VehicleSchema }) dto: VehicleDto) {
    return this.svc.saveVehicle(who, dto, id);
  }

  @Post('vehicles/:id/archive')
  @HttpCode(200)
  archive(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.archiveVehicle(who, id, true);
  }

  @Post('vehicles/:id/restore')
  @HttpCode(200)
  restore(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.svc.archiveVehicle(who, id, false);
  }

  @Get('vehicles/:id/stats')
  stats(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: StatsQuery }) q: StatsQueryDto) {
    return this.svc.vehicleStats(who, id, q);
  }

  @Get('transport/alerts')
  alerts(@Ctx() who: AuthUser) {
    return this.svc.alerts(who);
  }

  @Get('trips')
  trips(@Ctx() who: AuthUser, @Query({ schema: TripListQuery }) q: TripListQueryDto) {
    return this.svc.trips(who, q);
  }

  @Post('trips')
  createTrip(@Ctx() who: AuthUser, @Body({ schema: TripSchema }) dto: TripDto) {
    return this.svc.saveTrip(who, dto);
  }

  @Put('trips/:id')
  updateTrip(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: TripSchema }) dto: TripDto) {
    return this.svc.saveTrip(who, dto, id);
  }

  @Post('trips/:id/status')
  @HttpCode(200)
  tripStatus(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: TripStatusSchema }) dto: TripStatusDto) {
    return this.svc.setTripStatus(who, id, dto);
  }

  @Get('transport/costs')
  costs(@Ctx() who: AuthUser, @Query({ schema: CostListQuery }) q: CostListQueryDto) {
    return this.svc.costs(who, q);
  }

  @Post('transport/costs')
  addCost(@Ctx() who: AuthUser, @Body({ schema: TransportCostSchema }) dto: TransportCostDto) {
    return this.svc.addCost(who, dto);
  }

  @Get('parcels')
  parcels(@Ctx() who: AuthUser, @Query({ schema: ParcelListQuery }) q: ParcelListQueryDto) {
    return this.svc.parcels(who, q);
  }

  @Delete('parcels/test')
  removeTest(@Ctx() who: AuthUser) {
    return this.svc.removeTestParcels(who);
  }

  @Post('parcels')
  createParcel(@Ctx() who: AuthUser, @Body({ schema: ParcelSchema }) dto: ParcelDto) {
    return this.svc.saveParcel(who, dto);
  }

  @Put('parcels/:id')
  updateParcel(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ParcelSchema }) dto: ParcelDto) {
    return this.svc.saveParcel(who, dto, id);
  }

  @Post('parcels/:id/status')
  @HttpCode(200)
  parcelStatus(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ParcelStatusSchema }) dto: ParcelStatusDto) {
    return this.svc.setParcelStatus(who, id, dto);
  }

  @Get('messages')
  messages(@Ctx() who: AuthUser, @Query({ schema: MessageListQuery }) q: MessageListQueryDto) {
    return this.svc.messages(who, q);
  }

  @Post('messages')
  logMessage(@Ctx() who: AuthUser, @Body({ schema: MessageSchema }) dto: MessageDto) {
    return this.svc.logMessage(who, dto);
  }
}
