import { Controller, Get } from '@nestjs/common';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { HomeService } from '../services/home.service.js';

/**
 * GET /api/v1/home    the whole home screen in one call: tiles, today's sales and cash, dues both
 *                     ways, 14 days of sales, imports/exports, factory orders, what needs attention.
 *                     Parts the role cannot open are left out. (GET /dashboard stays for the short form.)
 */
@Controller('home')
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get() get(@Ctx() w: AuthUser) {
    return this.home.home(w);
  }
}
