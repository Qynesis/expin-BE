import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { uuid } from '../../../common/validation.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Access, Ctx } from '../../auth/decorators/auth.decorators.js';
import { CategorySchema, type CategoryDto } from '../dto/categories.dto.js';
import { CategoriesService } from '../services/categories.service.js';

/**
 * GET  /api/v1/categories
 * POST   /api/v1/categories       { name, parentId? }
 * PATCH  /api/v1/categories/:id   { name, parentId? }   rename or move
 * DELETE /api/v1/categories/:id   only when it has no products and no sub categories
 */
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Access(['products', 'raw-materials'], 'view')
  @Get()
  list() {
    return this.categories.list();
  }

  @Access(['products', 'raw-materials'], 'edit')
  @Post()
  create(@Ctx() who: AuthUser, @Body({ schema: CategorySchema }) dto: CategoryDto) {
    return this.categories.create(who, dto);
  }

  @Access(['products', 'raw-materials'], 'edit')
  @Patch(':id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: CategorySchema }) dto: CategoryDto) {
    return this.categories.update(who, id, dto);
  }

  @Access(['products', 'raw-materials'], 'edit')
  @Delete(':id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.categories.remove(who, id);
  }
}
