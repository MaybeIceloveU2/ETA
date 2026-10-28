import { Injectable } from '@nestjs/common';

export interface HealthReport {
  status: 'ok' | 'degraded';
  uptimeSeconds: number;
  timestamp: string;
}

@Injectable()
export class HealthService {
  async check(): Promise<HealthReport> {
    return {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
