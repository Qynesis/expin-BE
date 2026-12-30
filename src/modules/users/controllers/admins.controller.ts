import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx, SuperadminOnly } from '../../auth/decorators/auth.decorators.js';
import { SYSTEM_ROLES } from '../../roles/domain/permissions.js';
import { CreateAdminSchema, GrantsSchema, UserListQuery, type CreateAdminDto, type GrantsDto, type UserListQueryDto } from '../dto/users.dto.js';
import { UsersService } from '../services/users.service.js';

/**
 * The Superadmin's registry of admins.
 *
 * GET  /api/v1/admins    every admin: status, hold reason, last sign-in, who created them
 * POST /api/v1/admins    { name, email?, phone?, password }  a new admin
 * PUT  /api/v1/admins/:id/grants  { grants: ['records.edit', 'records.delete', 'subInvoices.approve'] }  rights over saved records
 *
 * To change, hold, release, reset or remove an admin, the Superadmin uses the /api/v1/users/:id routes.
 */
@SuperadminOnly()
@Controller('admins')
export class AdminsController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@Query({ schema: UserListQuery }) q: UserListQueryDto) {
    return this.users.list(q, SYSTEM_ROLES.admin.key);
  }

  @Post()
  create(@Ctx() who: AuthUser, @Body({ schema: CreateAdminSchema }) dto: CreateAdminDto) {
    return this.users.createAdmin(who, dto);
  }

  /** { grants }: which rights over saved records this admin has (the whole list; [] = none) */
  @Put(':id/grants')
  grants(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: GrantsSchema }) dto: GrantsDto) {
    return this.users.setGrants(who, id, dto);
  }
}
