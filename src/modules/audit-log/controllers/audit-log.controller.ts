import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { isoDate, pageQuery, uuid } from '../../../common/validation.js';
import { AdminOnly, Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { AuditLogService } from '../services/audit-log.service.js';

const AuditQuery = pageQuery.omit({ q: true }).extend({
  action: z.string().trim().max(80).optional(),
  actorId: uuid.optional(),
  target: z.string().trim().max(120).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

/**
 * GET /api/v1/audit?page&size&action&actorId&target&from&to   admin: newest first, with the actor's name
 * GET /api/v1/audit/actions                                   admin: action names with counts (filter list)
 * Details never hold passwords, tokens or keys (docs 05 §5.8).
 */
@AdminOnly()
@Controller('audit')
export class AuditLogController {
  constructor(private readonly audit: AuditLogService) {}

  @Get()
  list(@Ctx() who: AuthUser, @Query({ schema: AuditQuery }) q: z.infer<typeof AuditQuery>) {
    return this.audit.list(who, q);
  }

  @Get('actions')
  actions(@Ctx() who: AuthUser) {
    return this.audit.actions(who);
  }
}
