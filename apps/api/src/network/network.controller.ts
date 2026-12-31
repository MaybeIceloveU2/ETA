import { BadRequestException, Controller, Get, Param, Query } from '@nestjs/common';
import { NetworkService } from './network.service.js';

function parseCoordinate(value: string | undefined, name: string, max: number): number {
  const n = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(n) || Math.abs(n) > max) {
    throw new BadRequestException(`${name} must be a number between -${max} and ${max}`);
  }
  return n;
}

@Controller()
export class NetworkController {
  constructor(private readonly network: NetworkService) {}

  /** GET /api/routes — all active routes with GeoJSON geometry */
  @Get('routes')
  listRoutes() {
    return this.network.listRoutes();
  }

  /** GET /api/routes/:id — one route with its ordered stops per direction */
  @Get('routes/:id')
  getRoute(@Param('id') id: string) {
    return this.network.getRoute(id);
  }

  /** GET /api/routes/:id/crowding?direction=0&days=28 — usual crowding per hour (UC003) */
  @Get('routes/:id/crowding')
  crowding(
    @Param('id') id: string,
    @Query('direction') direction?: string,
    @Query('days') days?: string,
  ) {
    if (direction !== undefined && direction !== '0' && direction !== '1') {
      throw new BadRequestException('direction must be 0 or 1');
    }
    const n = days === undefined ? 28 : Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 90) {
      throw new BadRequestException('days must be an integer between 1 and 90');
    }
    return this.network.crowdingHistory(
      id,
      direction === undefined ? undefined : direction === '1' ? 1 : 0,
      n,
    );
  }

  /** GET /api/stops — every stop on an active route */
  @Get('stops')
  listStops() {
    return this.network.listStops();
  }

  /** GET /api/stops/nearest?lat=52.39&lon=13.06&limit=5 */
  @Get('stops/nearest')
  nearestStops(
    @Query('lat') lat?: string,
    @Query('lon') lon?: string,
    @Query('limit') limit?: string,
  ) {
    const n = limit === undefined ? 5 : Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 50) {
      throw new BadRequestException('limit must be an integer between 1 and 50');
    }
    return this.network.nearestStops(
      parseCoordinate(lat, 'lat', 90),
      parseCoordinate(lon, 'lon', 180),
      n,
    );
  }

  /** GET /api/vehicles — fleet list for labels in the UI */
  @Get('vehicles')
  listVehicles() {
    return this.network.listVehicles();
  }
}
