import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module.js';
import { DatabaseModule } from './db/database.module.js';
import { EtaModule } from './eta/eta.module.js';
import { HealthModule } from './health/health.module.js';
import { NetworkModule } from './network/network.module.js';
import { RedisModule } from './redis/redis.module.js';
import { TelemetryModule } from './telemetry/telemetry.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    DatabaseModule,
    RedisModule,
    HealthModule,
    NetworkModule,
    TelemetryModule,
    EtaModule,
    AuthModule,
  ],
})
export class AppModule {}
