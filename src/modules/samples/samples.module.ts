import { Module } from '@nestjs/common';
import { SamplesController } from './controllers/samples.controller.js';
import { SamplesService } from './services/samples.service.js';

/** Sample delivery and courier data (docs 04 §4.21). */
@Module({ controllers: [SamplesController], providers: [SamplesService] })
export class SamplesModule {}
