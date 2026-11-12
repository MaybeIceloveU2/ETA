import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { DeviceKeyGuard } from './device-key.guard.js';
import { LiveStore } from './live-store.js';
import { validateTelemetry } from './telemetry.logic.js';
import { TelemetryService } from './telemetry.service.js';

@Controller()
export class TelemetryController {
  constructor(
    private readonly telemetry: TelemetryService,
    private readonly store: LiveStore,
  ) {}

  /** POST /api/telemetry — one GPS + passenger-count reading from a vehicle device (UC005) */
  @Post('telemetry')
  @HttpCode(202)
  @UseGuards(DeviceKeyGuard)
  async ingest(@Body() body: unknown) {
    const result = validateTelemetry(body);
    if (!result.ok) throw new BadRequestException(result.errors);
    const { accepted, live } = await this.telemetry.ingest(result.value);
    return { accepted, live };
  }

  /** GET /api/telemetry/devices — registered trackers, for the simulator */
  @Get('telemetry/devices')
  @UseGuards(DeviceKeyGuard)
  devices() {
    return this.telemetry.listDevices();
  }

  /** GET /api/vehicles/live — every vehicle on the road right now (initial map load) */
  @Get('vehicles/live')
  live() {
    return this.store.all();
  }
}
