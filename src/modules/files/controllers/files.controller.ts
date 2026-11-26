import { Body, Controller, Delete, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import { FileIdSchema, UploadSchema, type UploadDto } from '../dto/files.dto.js';
import { FilesService } from '../services/files.service.js';

/**
 * POST   /api/v1/files                 { name, type, data: base64 } → { id, name, type, size }   (≤ 3 MB)
 * GET    /api/v1/files?id=             → { name, type, data }      (the app's current call)
 * GET    /api/v1/files/:id/download    the bytes, as a download
 * GET    /api/v1/files/:id/link        → { url } a 5-minute Cloudinary link (null on local storage)
 * DELETE /api/v1/files?id=             only while not on a saved payment
 */
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post()
  upload(@Ctx() who: AuthUser, @Body({ schema: UploadSchema }) dto: UploadDto) {
    return this.files.upload(who, dto);
  }

  @Get()
  getInline(@Query('id', { schema: FileIdSchema }) id: string) {
    return this.files.getInline(id);
  }

  @Get(':id/download')
  async download(@Param('id', { schema: FileIdSchema }) id: string, @Res() res: Response) {
    const f = await this.files.download(id);
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Length', String(f.bytes.length));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.end(f.bytes);
  }

  @Get(':id/link')
  link(@Param('id', { schema: FileIdSchema }) id: string) {
    return this.files.link(id);
  }

  @Delete()
  remove(@Ctx() who: AuthUser, @Query('id', { schema: FileIdSchema }) id: string) {
    return this.files.remove(who, id);
  }
}
