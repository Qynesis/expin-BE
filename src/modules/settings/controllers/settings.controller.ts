import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import {
  AccountHeadSchema, ArchiveSchema, CourierSettingsSchema, FieldListQuery, FieldSchema, HeadListQuery, MessagingSettingsSchema,
  type AccountHeadDto, type ArchiveDto, type CourierSettingsDto, type FieldDto, type FieldListQueryDto, type HeadListQueryDto,
  type MessagingSettingsDto,
} from '../dto/settings.dto.js';
import { SettingsService } from '../services/settings.service.js';

/**
 * Access is checked in the service (admins for fields and courier/messaging changes).
 *
 * Custom fields   GET /fields?entity · POST /fields (admin) · DELETE /fields/:id (admin)
 * Account heads   GET /account-heads?group&archived · POST /account-heads · PUT /account-heads/:id
 *                 POST /account-heads/:id/archive { archived }
 * Courier         GET /courier/settings · PUT /courier/settings (admin)
 * Messaging       GET /messages/settings · PUT /messages/settings (admin)
 */
@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('fields')
  fields(@Query({ schema: FieldListQuery }) q: FieldListQueryDto) {
    return this.settings.fields(q);
  }

  @Post('fields')
  addField(@Ctx() who: AuthUser, @Body({ schema: FieldSchema }) dto: FieldDto) {
    return this.settings.addField(who, dto);
  }

  @Delete('fields/:id')
  removeField(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.settings.removeField(who, id);
  }

  @Get('account-heads')
  heads(@Ctx() who: AuthUser, @Query({ schema: HeadListQuery }) q: HeadListQueryDto) {
    return this.settings.heads(who, q);
  }

  @Post('account-heads')
  createHead(@Ctx() who: AuthUser, @Body({ schema: AccountHeadSchema }) dto: AccountHeadDto) {
    return this.settings.saveHead(who, dto);
  }

  @Put('account-heads/:id')
  updateHead(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: AccountHeadSchema }) dto: AccountHeadDto) {
    return this.settings.saveHead(who, dto, id);
  }

  @Post('account-heads/:id/archive')
  @HttpCode(200)
  archiveHead(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: ArchiveSchema }) dto: ArchiveDto) {
    return this.settings.archiveHead(who, id, dto.archived);
  }

  @Get('courier/settings')
  courier(@Ctx() who: AuthUser) {
    return this.settings.courier(who);
  }

  @Put('courier/settings')
  saveCourier(@Ctx() who: AuthUser, @Body({ schema: CourierSettingsSchema }) dto: CourierSettingsDto) {
    return this.settings.saveCourier(who, dto);
  }

  @Get('messages/settings')
  messaging(@Ctx() who: AuthUser) {
    return this.settings.messaging(who);
  }

  @Put('messages/settings')
  saveMessaging(@Ctx() who: AuthUser, @Body({ schema: MessagingSettingsSchema }) dto: MessagingSettingsDto) {
    return this.settings.saveMessaging(who, dto);
  }
}
