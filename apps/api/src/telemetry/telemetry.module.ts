import { Module } from '@nestjs/common';
import { DeviceKeyGuard } from './device-key.guard.js';
import { LiveGateway } from './live.gateway.js';
import { LiveStore } from './live-store.js';
import { TelemetryController } from './telemetry.controller.js';
import { TelemetryService } from './telemetry.service.js';

@Module({
  controllers: [TelemetryController],
  providers: [TelemetryService, LiveStore, LiveGateway, DeviceKeyGuard],
  exports: [LiveStore, TelemetryService],
})
export class TelemetryModule {}
