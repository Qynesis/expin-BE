import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { ChatSchema, type ChatDto } from '../dto/assistant.dto.js';
import { AssistantService } from '../services/assistant.service.js';

/**
 * GET  /api/v1/assistant          { ai }  whether Claude is set up (ANTHROPIC_API_KEY)
 * POST /api/v1/assistant/chat     { messages: [{ role, text }] } → { reply, used, ai }
 *                                 20 questions a minute (429 after that). Read-only: it never changes anything.
 */
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get() status() {
    return this.assistant.status();
  }

  @Post('chat')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  chat(@Ctx() w: AuthUser, @Body({ schema: ChatSchema }) b: ChatDto) {
    return this.assistant.chat(w, b);
  }
}
