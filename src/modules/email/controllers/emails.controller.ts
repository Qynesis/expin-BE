import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { uuid } from '../../../common/validation.js';
import { AdminOnly, Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { EmailListQuery, TestEmailSchema, type EmailListQueryDto, type TestEmailDto } from '../dto/emails.dto.js';
import { EmailTestService } from '../services/email-test.service.js';
import { EmailOutboxService } from '../services/email-outbox.service.js';

/**
 * Admins only.
 *
 * GET  /api/v1/emails             the email log ?status=queued|sending|sent|failed&to&template&page&size
 * POST /api/v1/emails/test        { to? } send a test email now (to yourself by default) – checks the settings
 * POST /api/v1/emails/:id/retry   put a failed email back in the queue
 */
@AdminOnly()
@Controller('emails')
export class EmailsController {
  constructor(
    private readonly outbox: EmailOutboxService,
    private readonly tester: EmailTestService,
  ) {}

  @Get()
  list(@Query({ schema: EmailListQuery }) q: EmailListQueryDto) {
    return this.outbox.list(q);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('test')
  @HttpCode(200)
  test(@Ctx() who: AuthUser, @Body({ schema: TestEmailSchema }) dto: TestEmailDto) {
    return this.tester.sendTest(who, dto);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.outbox.retry(who, id);
  }
}
