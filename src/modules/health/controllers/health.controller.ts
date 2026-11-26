import { Controller, Get } from '@nestjs/common';
import { HealthCheck } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../auth/decorators/auth.decorators.js';
import { HealthService } from '../services/health.service.js';

/**
 * For load balancers, uptime monitors and the app. No sign-in, not rate limited.
 *
 * GET /api/v1/health/live    the process answers
 * GET /api/v1/health/ready   database, file storage and memory are fine
 * GET /api/v1/status         what the app's status call expects
 */
@Public()
@SkipThrottle()
@Controller()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('health/live')
  live() {
    return this.health.live();
  }

  @Get('health/ready')
  @HealthCheck()
  ready() {
    return this.health.ready();
  }

  @Get('status')
  status() {
    return this.health.status();
  }
}
