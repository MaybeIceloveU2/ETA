import { Module } from '@nestjs/common';
import { TelemetryModule } from '../telemetry/telemetry.module.js';
import { EtaController } from './eta.controller.js';
import { EtaService } from './eta.service.js';

@Module({
  imports: [TelemetryModule],
  controllers: [EtaController],
  providers: [EtaService],
})
export class EtaModule {}
