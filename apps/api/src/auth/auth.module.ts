import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { JsonBodyGuard, SessionGuard } from './auth.guards.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionGuard, JsonBodyGuard],
  // Admin routes reuse the guards
  exports: [AuthService, SessionGuard, JsonBodyGuard],
})
export class AuthModule {}
