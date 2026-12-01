import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import { Throttle } from '@nestjs/throttler';
import { requestIdOf, type AuthUser } from '../types/auth-context.js';
import {
  ChangeOwnPasswordSchema, LoginSchema, UpdateOwnProfileSchema,
  type ChangeOwnPasswordDto, type LoginDto, type UpdateOwnProfileDto,
} from '../dto/auth.dto.js';
import { AuthService } from '../services/auth.service.js';
import { Ctx, Public, SuperadminOnly } from '../decorators/auth.decorators.js';
import type { ClientMeta } from '../services/session.service.js';

type HttpReq = { id?: unknown; ip?: string; headers: Record<string, string | string[] | undefined> };

const metaOf = (req: HttpReq): ClientMeta => ({
  ip: req.ip ?? '',
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
  requestId: requestIdOf(req.id),
});

/**
 * POST /api/v1/login            { login: email or phone, password } → { token, user }
 * POST /api/v1/logout
 * POST /api/v1/logout-others    sign out on every other device
 * GET  /api/v1/me               who am I + every screen's access level
 * PATCH /api/v1/me              { name?, email?, phone? }   the Superadmin's own profile
 * POST /api/v1/me/password      { current, next }
 */
@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) // per IP, on top of the per-account lockout
  @Post('login')
  @HttpCode(200)
  login(@Body({ schema: LoginSchema }) dto: LoginDto, @Req() req: HttpReq) {
    return this.auth.login(dto, metaOf(req));
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Ctx() who: AuthUser) {
    await this.auth.logout(who);
    return { ok: true };
  }

  @Post('logout-others')
  @HttpCode(200)
  async logoutOthers(@Ctx() who: AuthUser) {
    return { ok: true, ended: await this.auth.logoutOthers(who) };
  }

  @Get('me')
  me(@Ctx() who: AuthUser) {
    return this.auth.me(who);
  }

  @SuperadminOnly()
  @Patch('me')
  updateOwnProfile(@Ctx() who: AuthUser, @Body({ schema: UpdateOwnProfileSchema }) dto: UpdateOwnProfileDto) {
    return this.auth.updateOwnProfile(who, dto);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('me/password')
  @HttpCode(200)
  async changeOwnPassword(@Ctx() who: AuthUser, @Body({ schema: ChangeOwnPasswordSchema }) dto: ChangeOwnPasswordDto) {
    await this.auth.changeOwnPassword(who, dto);
    return { ok: true };
  }

  /** Where this person is signed in: device, address, last use; `current` marks this device. */
  @Get('me/sessions')
  sessions(@Ctx() who: AuthUser) {
    return this.auth.mySessions(who);
  }

  /** Sign out one other device (the current one uses POST /logout). */
  @Delete('me/sessions/:id')
  endSession(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.auth.endSession(who, id);
  }
}
