import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { AdminOnly, Ctx, SuperadminOnly } from '../../auth/decorators/auth.decorators.js';
import {
  CreateUserSchema, HoldSchema, SetPasswordSchema, UpdateUserSchema, UserListQuery,
  type CreateUserDto, type HoldDto, type SetPasswordDto, type UpdateUserDto, type UserListQueryDto,
} from '../dto/users.dto.js';
import { UsersService } from '../services/users.service.js';

/**
 * Accounts. Admins may list them and look after them (password, hold, release, unlock);
 * only the Superadmin creates, edits and removes people. Who may change whom: UsersService.
 *
 * GET    /api/v1/users                  ?page&size&q&status&roleId
 * GET    /api/v1/users/:id
 * POST   /api/v1/users                  Superadmin  { name, email?, phone?, password, roleId, employeeId? }
 * PATCH  /api/v1/users/:id              Superadmin  { name?, email?, phone?, roleId?, employeeId? }
 * POST   /api/v1/users/:id/password     { password }    set a new password for them
 * POST   /api/v1/users/:id/hold         { reason }      restrict the account
 * POST   /api/v1/users/:id/release                      lift the hold
 * POST   /api/v1/users/:id/unlock                       clear a wrong-password lockout
 * DELETE /api/v1/users/:id              Superadmin
 */
@AdminOnly()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@Query({ schema: UserListQuery }) q: UserListQueryDto) {
    return this.users.list(q);
  }

  @Get(':id')
  get(@Param('id', { schema: uuid }) id: string) {
    return this.users.get(id);
  }

  @SuperadminOnly()
  @Post()
  create(@Ctx() who: AuthUser, @Body({ schema: CreateUserSchema }) dto: CreateUserDto) {
    return this.users.create(who, dto);
  }

  @SuperadminOnly()
  @Patch(':id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateUserSchema }) dto: UpdateUserDto) {
    return this.users.update(who, id, dto);
  }

  @Post(':id/password')
  @HttpCode(200)
  setPassword(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: SetPasswordSchema }) dto: SetPasswordDto) {
    return this.users.setPassword(who, id, dto);
  }

  @Post(':id/hold')
  @HttpCode(200)
  hold(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: HoldSchema }) dto: HoldDto) {
    return this.users.hold(who, id, dto);
  }

  @Post(':id/release')
  @HttpCode(200)
  release(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.users.release(who, id);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  unlock(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.users.unlock(who, id);
  }

  @SuperadminOnly()
  @Delete(':id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.users.remove(who, id);
  }
}
