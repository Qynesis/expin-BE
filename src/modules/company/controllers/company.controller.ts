import { Body, Controller, Get, Patch } from '@nestjs/common';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { AdminOnly, Ctx } from '../../auth/decorators/auth.decorators.js';
import { UpdateCompanySchema, type UpdateCompanyDto } from '../dto/company.dto.js';
import { CompanyService } from '../services/company.service.js';

/**
 * GET   /api/v1/company   the company profile (anyone signed in)
 * PATCH /api/v1/company   admins only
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
}
