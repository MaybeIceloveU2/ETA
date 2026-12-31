import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AdminGuard, JsonBodyGuard, SessionGuard } from './auth.guards.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionGuard, AdminGuard, JsonBodyGuard],
  // Admin routes reuse the guards
  exports: [AuthService, SessionGuard, AdminGuard, JsonBodyGuard],
})
export class AuthModule {}
