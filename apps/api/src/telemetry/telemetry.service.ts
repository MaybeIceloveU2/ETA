import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { gpsLogs, routes, vehicles } from '../db/schema.js';
import { LiveGateway } from './live.gateway.js';
import { LiveStore } from './live-store.js';
import {
  crowdingLevel,
  nextHeading,
  type LiveVehicle,
  type TelemetryInput,
} from './telemetry.logic.js';

interface DeviceInfo {
  vehicleId: string;
  label: string;
  capacity: number;
  isActive: boolean;
}

/** Fleet and route lists change rarely; caching them saves two queries per message. */
const LOOKUP_TTL_MS = 30_000;
const FORCED_RELOAD_MIN_MS = 2_000;

export interface IngestResult {
  accepted: boolean;
  /** false when a newer reading was already stored, so the live map was not updated */
  live: boolean;
  vehicle: LiveVehicle;
}

@Injectable()
export class TelemetryService {
  private devices = new Map<string, DeviceInfo>();
  private routeIds = new Set<string>();
  private loadedAt = 0;

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly store: LiveStore,
    private readonly gateway: LiveGateway,
  ) {}

  /**
   * UC005 main flow: identify the device → store the reading in history → update the
   * vehicle's live state → push it to passengers.
   */
  async ingest(input: TelemetryInput, receivedAt = new Date()): Promise<IngestResult> {
    const device = await this.findDevice(input.trackerId);
    if (!device) throw new NotFoundException(`Unknown tracker ${input.trackerId}`);
    if (!device.isActive) throw new ForbiddenException(`Vehicle ${device.label} is deactivated`);
    if (input.routeId && !(await this.routeExists(input.routeId))) {
      throw new BadRequestException(`Unknown route ${input.routeId}`);
    }

    const recordedAt = input.recordedAt ? new Date(input.recordedAt) : receivedAt;
    const previous = await this.store.get(device.vehicleId);
    const passengerCount = input.passengerCount ?? previous?.passengerCount ?? null;

    const vehicle: LiveVehicle = {
      vehicleId: device.vehicleId,
      label: device.label,
      capacity: device.capacity,
      lat: input.lat,
      lon: input.lon,
      speedKmh: input.speedKmh ?? null,
      heading: nextHeading(previous, input),
      passengerCount,
      occupancy: passengerCount === null ? null : round(passengerCount / device.capacity, 2),
      crowding: crowdingLevel(passengerCount, device.capacity),
      routeId: input.routeId ?? null,
      direction: input.direction ?? null,
      recordedAt: recordedAt.toISOString(),
      receivedAt: receivedAt.toISOString(),
    };

    // History first: even a late, out-of-order reading is a valid data point for analysis
    await this.db.insert(gpsLogs).values({
      vehicleId: device.vehicleId,
      routeId: input.routeId,
      direction: input.direction,
      recordedAt,
      lat: input.lat,
      lon: input.lon,
      speedKmh: input.speedKmh,
      passengerCount: input.passengerCount,
    });

    const live = await this.store.setIfNewer(vehicle);
    if (live) {
      this.gateway.broadcast(vehicle);
      if (input.passengerCount !== undefined && input.passengerCount !== previous?.passengerCount) {
        await this.db
          .update(vehicles)
          .set({ currentLoad: input.passengerCount })
          .where(eq(vehicles.id, device.vehicleId));
      }
    }
    return { accepted: true, live, vehicle };
  }

  /** Devices the simulator may impersonate (device-key protected). */
  async listDevices() {
    await this.refreshLookups(true);
    return [...this.devices.entries()]
      .filter(([, d]) => d.isActive)
      .map(([trackerId, d]) => ({ trackerId, label: d.label, capacity: d.capacity }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  /** Call after the fleet or routes change, so the next reading sees it at once, not up to 30 s later. */
  invalidateLookups() {
    this.loadedAt = 0;
  }

  private async findDevice(trackerId: string): Promise<DeviceInfo | undefined> {
    await this.refreshLookups();
    if (!this.devices.has(trackerId)) await this.refreshLookups(true); // maybe added just now
    return this.devices.get(trackerId);
  }

  private async routeExists(routeId: string): Promise<boolean> {
    await this.refreshLookups();
    if (!this.routeIds.has(routeId)) await this.refreshLookups(true);
    return this.routeIds.has(routeId);
  }

  private async refreshLookups(force = false) {
    const age = Date.now() - this.loadedAt;
    // A forced reload is still limited, so a stream of bad tracker ids cannot hammer the DB
    if (age < (force ? FORCED_RELOAD_MIN_MS : LOOKUP_TTL_MS)) return;
    const [fleet, routeRows] = await Promise.all([
      this.db
        .select({
          trackerId: vehicles.trackerId,
          vehicleId: vehicles.id,
          label: vehicles.label,
          capacity: vehicles.capacity,
          isActive: vehicles.isActive,
        })
        .from(vehicles),
      this.db.select({ id: routes.id }).from(routes),
    ]);
    this.devices = new Map(fleet.map(({ trackerId, ...info }) => [trackerId, info]));
    this.routeIds = new Set(routeRows.map((r) => r.id));
    this.loadedAt = Date.now();
  }
}

function round(value: number, digits: number) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
