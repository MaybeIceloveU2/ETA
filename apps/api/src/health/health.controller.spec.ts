import { Test } from '@nestjs/testing';
import { DRIZZLE } from '../db/database.module.js';
import { REDIS } from '../redis/redis.module.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

async function createController(db: unknown, redis: unknown) {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [
      HealthService,
      { provide: DRIZZLE, useValue: db },
      { provide: REDIS, useValue: redis },
    ],
  }).compile();
  return moduleRef.get(HealthController);
}

describe('HealthController', () => {
  it('reports ok when database and redis are reachable', async () => {
    const controller = await createController(
      { execute: async () => ({ rows: [{ version: '3.4.2' }] }) },
      { ping: async () => 'PONG' },
    );

    const report = await controller.check();

    expect(report.status).toBe('ok');
    expect(report.dependencies).toEqual({ database: 'up', postgis: '3.4.2', redis: 'up' });
  });

  it('reports degraded when the database is down', async () => {
    const controller = await createController(
      {
        execute: async () => {
          throw new Error('connection refused');
        },
      },
      { ping: async () => 'PONG' },
    );

    const report = await controller.check();

    expect(report.status).toBe('degraded');
    expect(report.dependencies.database).toBe('down');
  });
});
