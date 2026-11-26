import { Module } from '@nestjs/common';
import { SetupService } from './services/setup.service.js';

@Module({ providers: [SetupService] })
export class SetupModule {}
