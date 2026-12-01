import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public } from '../../auth/decorators/auth.decorators.js';
import { HooksService } from '../services/hooks.service.js';

const Provider = z.enum(['steadfast', 'pathao', 'redx']);
const Key = z.string().min(32).max(200);

/**
 * Webhooks – public, each proves itself (see hooks.service.ts). Give the provider these addresses:
 *
 * POST /api/v1/hooks/courier/:provider/:key   Steadfast / Pathao / RedX status changes (key = COURIER_WEBHOOK_KEY)
 * GET  /api/v1/hooks/whatsapp                 Meta's verify handshake (WHATSAPP_VERIFY_TOKEN) → the challenge
 * POST /api/v1/hooks/whatsapp                 delivery receipts, signed with WHATSAPP_APP_SECRET
 */
@Public()
@Controller('hooks')
export class HooksController {
  constructor(private readonly hooks: HooksService) {}

  @Post('courier/:provider/:key')
  @HttpCode(200)
  courier(@Param('provider', { schema: Provider }) provider: z.infer<typeof Provider>, @Param('key', { schema: Key }) key: string, @Body() body: unknown) {
    return this.hooks.courierEvent(provider, key, body && typeof body === 'object' ? (body as Record<string, unknown>) : {});
  }

  @Get('whatsapp')
  verify(@Res() res: Response, @Query('hub.mode') mode?: string, @Query('hub.verify_token') token?: string, @Query('hub.challenge') challenge?: string) {
    // Meta expects the challenge back as plain text, not JSON
    res.type('text/plain').send(this.hooks.whatsappVerify(mode, token, challenge));
  }

  @Post('whatsapp')
  @HttpCode(200)
  whatsapp(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-hub-signature-256') signature: string | undefined, @Body() body: unknown) {
    return this.hooks.whatsappEvent(req.rawBody, signature, (body ?? {}) as Parameters<HooksService['whatsappEvent']>[2]);
  }
}
