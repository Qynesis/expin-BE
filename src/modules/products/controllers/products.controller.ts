import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { pageQuery, uuid, type PageQuery } from '../../../common/validation.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import {
  AdjustStockSchema, ProductListQuery, ProductSchema, UpdateProductSchema,
  type AdjustStockDto, type ProductDto, type ProductListQueryDto, type UpdateProductDto,
} from '../dto/products.dto.js';
import { ProductsService } from '../services/products.service.js';

/**
 * Screen access (products / raw-materials, view / edit) is checked in the service, because it
 * depends on the product's kind.
 *
 * GET   /api/v1/products                  ?page&size&q&kind&categoryId&archived&lowStock
 * GET   /api/v1/products/:id
 * GET   /api/v1/products/:id/stock-moves  stock history
 * POST  /api/v1/products
 * PATCH /api/v1/products/:id
 * POST  /api/v1/products/:id/archive      and /restore
 * DELETE /api/v1/products/:id             only a product never used in any record
 * POST  /api/v1/stock/adjust              { productId, qty (±), reason, note, date }
 */
@Controller()
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get('products')
  list(@Ctx() who: AuthUser, @Query({ schema: ProductListQuery }) q: ProductListQueryDto) {
    return this.products.list(who, q);
  }

  @Get('products/:id')
  get(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.products.get(who, id);
  }

  /** Stock = sum of the stock ledger, for every product → { ok, checked, differences[] } */
  @Get('stock/check')
  stockCheck(@Ctx() who: AuthUser) {
    return this.products.stockCheck(who);
  }

  @Get('products/:id/stock-moves')
  moves(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Query({ schema: pageQuery }) q: PageQuery) {
    return this.products.stockMoves(who, id, q);
  }

  @Post('products')
  create(@Ctx() who: AuthUser, @Body({ schema: ProductSchema }) dto: ProductDto) {
    return this.products.create(who, dto);
  }

  @Patch('products/:id')
  update(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateProductSchema }) dto: UpdateProductDto) {
    return this.products.update(who, id, dto);
  }

  @Delete('products/:id')
  remove(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.products.remove(who, id);
  }

  @Post('products/:id/archive')
  @HttpCode(200)
  archive(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.products.setArchived(who, id, true);
  }

  @Post('products/:id/restore')
  @HttpCode(200)
  restore(@Ctx() who: AuthUser, @Param('id', { schema: uuid }) id: string) {
    return this.products.setArchived(who, id, false);
  }

  @Post('stock/adjust')
  adjust(@Ctx() who: AuthUser, @Body({ schema: AdjustStockSchema }) dto: AdjustStockDto) {
    return this.products.adjustStock(who, dto);
  }
}
