import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { REDIS } from '../redis/redis.module.js';

type DependencyStatus = 'up' | 'down';

export interface HealthReport {
  status: 'ok' | 'degraded';
  uptimeSeconds: number;
  timestamp: string;
  dependencies: {
    database: DependencyStatus;
    postgis: string | null;
    redis: DependencyStatus;
  };
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async check(): Promise<HealthReport> {
    const [postgis, redis] = await Promise.all([this.checkDatabase(), this.checkRedis()]);
    const database: DependencyStatus = postgis === undefined ? 'down' : 'up';

    return {
      status: database === 'up' && redis === 'up' ? 'ok' : 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      dependencies: { database, postgis: postgis ?? null, redis },
    };
  }

  /** Returns the PostGIS version (null if the extension is missing), or undefined if the DB is unreachable. */
  private async checkDatabase(): Promise<string | null | undefined> {
    try {
      const result = await this.db.execute<{ version: string | null }>(
        sql`SELECT (SELECT extversion FROM pg_extension WHERE extname = 'postgis') AS version`,
      );
      return result.rows[0]?.version ?? null;
    } catch {
      return undefined;
    }
  }

  private async checkRedis(): Promise<DependencyStatus> {
    try {
      return (await this.redis.ping()) === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }
}
