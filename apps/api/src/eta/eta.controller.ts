import { BadRequestException, Controller, Get, Param, Query } from '@nestjs/common';
import { EtaService } from './eta.service.js';

@Controller()
export class EtaController {
  constructor(private readonly eta: EtaService) {}

  /** GET /api/stops/:id/arrivals?limit=5 — next vehicles at a stop (UC002) */
  @Get('stops/:id/arrivals')
  arrivals(@Param('id') id: string, @Query('limit') limit?: string) {
    const n = limit === undefined ? 5 : Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 20) {
      throw new BadRequestException('limit must be an integer between 1 and 20');
    }
    return this.eta.arrivals(id, n);
  }
}
