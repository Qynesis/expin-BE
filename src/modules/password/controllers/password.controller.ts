import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../auth/decorators/auth.decorators.js';
import type { ClientMeta } from '../../auth/services/session.service.js';
import { requestIdOf } from '../../auth/types/auth-context.js';
import {
  ForgotPasswordSchema, ResetPasswordSchema, VerifyCodeSchema,
  type ForgotPasswordDto, type ResetPasswordDto, type VerifyCodeDto,
} from '../dto/password.dto.js';
import { PasswordResetService } from '../services/password-reset.service.js';

type HttpReq = { id?: unknown; ip?: string; headers: Record<string, string | string[] | undefined> };

const metaOf = (req: HttpReq): ClientMeta => ({
  ip: req.ip ?? '',
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
  requestId: requestIdOf(req.id),
});

/**
 * "Forgot password" – public, rate limited per IP on top of the per-account limits.
 *
 * POST /api/v1/password/forgot        { login }                   → { ok, message, expiresInMinutes }
 * POST /api/v1/password/verify-code   { login, code }             → { ok }      (optional "next" step)
 * POST /api/v1/password/reset         { login, code, password }   → { ok, message }
 */
@Public()
@Controller('password')
export class PasswordController {
  constructor(private readonly resets: PasswordResetService) {}

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot')
  @HttpCode(200)
  forgot(@Body({ schema: ForgotPasswordSchema }) dto: ForgotPasswordDto, @Req() req: HttpReq) {
    return this.resets.forgot(dto, metaOf(req));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-code')
  @HttpCode(200)
  verify(@Body({ schema: VerifyCodeSchema }) dto: VerifyCodeDto, @Req() req: HttpReq) {
    return this.resets.verify(dto, metaOf(req));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reset')
  @HttpCode(200)
  reset(@Body({ schema: ResetPasswordSchema }) dto: ResetPasswordDto, @Req() req: HttpReq) {
    return this.resets.reset(dto, metaOf(req));
  }
}
