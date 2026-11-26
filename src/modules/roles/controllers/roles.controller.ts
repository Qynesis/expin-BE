import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { AdminOnly, Ctx, SuperadminOnly } from '../../auth/decorators/auth.decorators.js';
import { RoleSchema, UpdateRoleSchema, type RoleDto, type UpdateRoleDto } from '../dto/roles.dto.js';
import { RolesService } from '../services/roles.service.js';

/**
 * Admins may read roles; only the Superadmin creates, changes and deletes them.
 *
 * GET    /api/v1/roles          every role with its screens, cost/profit visibility and user count
 * GET    /api/v1/roles/pages    the screens a role can be given
 * POST   /api/v1/roles          Superadmin  { name, perms: { page: 'none'|'view'|'edit' }, see: { cost?, profit? } }
 * PATCH  /api/v1/roles/:id      Superadmin
 * DELETE /api/v1/roles/:id      Superadmin
 */
@AdminOnly()
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  list() {
    return this.roles.list();
  }

  @Get('pages')
  pages() {
    return this.roles.pages();
  }

  @SuperadminOnly()
  @Post()
  create(@Ctx() who: AuthUser, @Body({ schema: RoleSchema }) dto: RoleDto) {
    return this.roles.create(who, dto);
  }

  @SuperadminOnly()
  @Patch(':id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateRoleSchema }) dto: UpdateRoleDto) {
    return this.roles.update(who, id, dto);
  }

  @SuperadminOnly()
  @Delete(':id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.roles.remove(who, id);
  }
}
