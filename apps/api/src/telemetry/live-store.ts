import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import type { LiveVehicle } from './telemetry.logic.js';

const KEY = 'live:vehicles';

/** A vehicle that has not reported for this long is hidden from the live map. */
export const STALE_AFTER_MS = 2 * 60_000;

/**
 * Writes the new state only if it is not older than what is stored, in one atomic step.
 * Devices on mobile networks can deliver messages late or out of order; without this check a
 * delayed message would make the vehicle jump backwards on the map.
 */
const SET_IF_NEWER = `
local current = redis.call('HGET', KEYS[1], ARGV[1])
if current then
  local stored = cjson.decode(current)
  if stored.recordedAt > ARGV[3] then return 0 end
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 1
`;

/** Latest position of every vehicle, kept in one Redis hash (vehicleId → JSON). */
@Injectable()
export class LiveStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async get(vehicleId: string): Promise<LiveVehicle | null> {
    const raw = await this.redis.hget(KEY, vehicleId);
    return raw ? (JSON.parse(raw) as LiveVehicle) : null;
  }

  /** Returns false when a newer reading is already stored (the update was ignored). */
  async setIfNewer(vehicle: LiveVehicle): Promise<boolean> {
    // ISO 8601 UTC strings of equal length compare correctly as plain strings
    const result = await this.redis.eval(
      SET_IF_NEWER,
      1,
      KEY,
      vehicle.vehicleId,
      JSON.stringify(vehicle),
      vehicle.recordedAt,
    );
    return result === 1;
  }

  async all(now = Date.now()): Promise<LiveVehicle[]> {
    const entries = await this.redis.hvals(KEY);
    return entries
      .map((raw) => JSON.parse(raw) as LiveVehicle)
      .filter((v) => now - Date.parse(v.recordedAt) < STALE_AFTER_MS)
      .sort((a, b) => a.label.localeCompare(b.label));
  }
}
