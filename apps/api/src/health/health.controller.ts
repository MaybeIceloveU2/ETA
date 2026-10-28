import { Controller, Get } from '@nestjs/common';
import { HealthService, type HealthReport } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** GET /health — liveness check used by Docker, CI and uptime monitors. */
  @Get()
  check(): Promise<HealthReport> {
    return this.health.check();
  }
}
