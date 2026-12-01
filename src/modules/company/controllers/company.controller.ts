import { Body, Controller, Delete, Get, Param, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { AdminOnly, Ctx, Public } from '../../auth/decorators/auth.decorators.js';
import { LogoIdSchema, LogoSchema, UpdateCompanySchema, type LogoDto, type UpdateCompanyDto } from '../dto/company.dto.js';
import { CompanyService } from '../services/company.service.js';

/**
 * GET    /api/v1/company            the company profile (anyone signed in)
 * PATCH  /api/v1/company            admins only
 * POST   /api/v1/company/logo       admins: { type: image/png|jpeg|webp, data: base64 } (≤ 512 KB) → profile
 * DELETE /api/v1/company/logo       admins: back to no logo
 * GET    /api/v1/company/logo/:id   public: the picture (cached; the id changes on every upload)
 */
@Controller('company')
export class CompanyController {
  constructor(private readonly company: CompanyService) {}

  @Get()
  get() {
    return this.company.get();
  }

  @AdminOnly()
  @Patch()
  update(@Ctx() who: AuthUser, @Body({ schema: UpdateCompanySchema }) dto: UpdateCompanyDto) {
    return this.company.update(who, dto);
  }

  @AdminOnly()
  @Post('logo')
  setLogo(@Ctx() who: AuthUser, @Body({ schema: LogoSchema }) dto: LogoDto) {
    return this.company.setLogo(who, dto);
  }

  @AdminOnly()
  @Delete('logo')
  removeLogo(@Ctx() who: AuthUser) {
    return this.company.removeLogo(who);
  }

  @Public()
  @Get('logo/:id')
  async logo(@Param('id', { schema: LogoIdSchema }) id: string, @Res() res: Response) {
    const f = await this.company.logo(id);
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Length', String(f.bytes.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(f.bytes);
  }
}
