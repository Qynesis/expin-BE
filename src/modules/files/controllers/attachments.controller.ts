import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import { AttachmentsService } from '../services/attachments.service.js';
import { AttachSchema, type AttachDto } from '../dto/files.dto.js';

/**
 * Receipts on payments (point 8). Needs edit on the payment's screen (checked in the service).
 *
 * POST /api/v1/attachments/attach   { target, id, file }
 * POST /api/v1/attachments/detach   { target, id, file }   the stored file is kept for the audit trail
 *
 * target: collection | supplierPayment | factoryPayment | expense | advance | investorTxn |
 *         transfer | taxPayment | expenseEntry
 */
@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post('attach')
  @HttpCode(200)
  attach(@Ctx() who: AuthUser, @Body({ schema: AttachSchema }) dto: AttachDto) {
    return this.attachments.attach(who, dto);
  }

  @Post('detach')
  @HttpCode(200)
  detach(@Ctx() who: AuthUser, @Body({ schema: AttachSchema }) dto: AttachDto) {
    return this.attachments.detach(who, dto);
  }
}
