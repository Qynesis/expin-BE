import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx, SuperadminOnly } from '../../auth/decorators/auth.decorators.js';
import { SYSTEM_ROLES } from '../../roles/domain/permissions.js';
import { CreateAdminSchema, UserListQuery, type CreateAdminDto, type UserListQueryDto } from '../dto/users.dto.js';
import { UsersService } from '../services/users.service.js';

/**
 * The Superadmin's registry of admins.
 *
 * GET  /api/v1/admins    every admin: status, hold reason, last sign-in, who created them
 * POST /api/v1/admins    { name, email?, phone?, password }  a new admin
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
}
