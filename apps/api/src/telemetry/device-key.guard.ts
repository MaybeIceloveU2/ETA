import { timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

export const DEVICE_KEY_HEADER = 'x-device-key';

/**
 * Only on-board devices (here: the simulator) may send telemetry. They share one API key from
 * DEVICE_API_KEY. A real deployment would give each device its own credential — noted in docs.
 */
@Injectable()
export class DeviceKeyGuard implements CanActivate {
  private readonly expected: Buffer | null;

  constructor(config: ConfigService) {
    const key = config.get<string>('DEVICE_API_KEY');
    this.expected = key ? Buffer.from(key) : null;
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.expected) {
      throw new ServiceUnavailableException('Telemetry is disabled: DEVICE_API_KEY is not set');
    }
    const header = context.switchToHttp().getRequest<Request>().headers[DEVICE_KEY_HEADER];
    const given = Buffer.from(typeof header === 'string' ? header : '');
    // Constant-time comparison so the key cannot be guessed from response timing
    if (given.length !== this.expected.length || !timingSafeEqual(given, this.expected)) {
      throw new UnauthorizedException('Invalid device key');
    }
    return true;
  }
}
