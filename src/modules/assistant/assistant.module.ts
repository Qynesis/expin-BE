import { Module } from '@nestjs/common';
import { AssistantController } from './controllers/assistant.controller.js';
import { AssistantService } from './services/assistant.service.js';

/** The "Ask" assistant: Claude (or the built-in answerer) over the person's own view of the books. */
@Module({ controllers: [AssistantController], providers: [AssistantService] })
export class AssistantModule {}
