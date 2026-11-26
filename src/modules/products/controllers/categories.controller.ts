import { Body, Controller, Get, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Access, Ctx } from '../../auth/decorators/auth.decorators.js';
import { CategorySchema, type CategoryDto } from '../dto/categories.dto.js';
import { CategoriesService } from '../services/categories.service.js';

/**
 * GET  /api/v1/categories
 * POST /api/v1/categories   { name, parentId? }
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
}
