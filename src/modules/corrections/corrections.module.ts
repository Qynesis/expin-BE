import { Module } from '@nestjs/common';
import { CorrectionsController } from './controllers/corrections.controller.js';
import { CorrectionsService } from './services/corrections.service.js';

/** Correcting and removing saved records: the Superadmin, or admins they allow (common/access.ts). */
@Module({ controllers: [CorrectionsController], providers: [CorrectionsService] })
export class CorrectionsModule {}
