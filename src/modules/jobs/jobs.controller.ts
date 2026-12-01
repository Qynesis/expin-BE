import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AdminOnly } from '../auth/decorators/auth.decorators.js';
import { JobsService, type JobName } from './jobs.service.js';

const JobNameSchema = z.enum(['courier-poll', 'stock-check', 'cleanup', 'reminders']);

@AdminOnly()
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  /** admin: every background job – on/off, schedule, last run and its result, next run */
  @Get()
  list() {
    return { items: this.jobs.list() };
  }

  /** admin: run one job now (also when the schedule is off) → its state with the result */
  @Post(':name/run')
  @HttpCode(200)
  run(@Param('name', { schema: JobNameSchema }) name: JobName) {
    return this.jobs.runNow(name);
  }
}
