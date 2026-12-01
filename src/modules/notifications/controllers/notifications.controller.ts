import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { MarkReadSchema, NoticeQuery, type MarkReadDto, type NoticeQueryDto } from '../dto/notifications.dto.js';
import { NotificationsService } from '../services/notifications.service.js';

/**
 * Alerts for the signed-in person (any role; each sees only alerts for screens they can open).
 *
 * GET  /api/v1/notifications?unread=true&kind=stock   { items: Notice & { read }, unread, total, kinds }
 * GET  /api/v1/notifications/count                    { unread }   (the bell badge)
 * POST /api/v1/notifications/read      { ids }        → { unread }
 * POST /api/v1/notifications/unread    { ids }        → { unread }
 * POST /api/v1/notifications/read-all                 → { unread: 0 }
 */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notices: NotificationsService) {}

  @Get() list(@Ctx() w: AuthUser, @Query({ schema: NoticeQuery }) q: NoticeQueryDto) {
    return this.notices.list(w, q);
  }
  @Get('count') count(@Ctx() w: AuthUser) {
    return this.notices.count(w);
  }
  @Post('read') @HttpCode(200) read(@Ctx() w: AuthUser, @Body({ schema: MarkReadSchema }) b: MarkReadDto) {
    return this.notices.markRead(w, b.ids);
  }
  @Post('unread') @HttpCode(200) unread(@Ctx() w: AuthUser, @Body({ schema: MarkReadSchema }) b: MarkReadDto) {
    return this.notices.markUnread(w, b.ids);
  }
  @Post('read-all') @HttpCode(200) readAll(@Ctx() w: AuthUser) {
    return this.notices.markAllRead(w);
  }
}
