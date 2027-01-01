import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { feedback, routes, stops, vehicles } from '../db/schema.js';
import { TelemetryService } from '../telemetry/telemetry.service.js';
import { pgError } from '../common/fields.js';
import {
  encodeCursor,
  type FeedbackQuery,
  type FeedbackStatus,
} from '../feedback/feedback.logic.js';
import { type RouteFields, UNIQUE_FIELDS, type VehicleFields } from './admin.logic.js';

/** Everything an admin sees about a vehicle. The public list leaves out plate and tracker. */
const ADMIN_VEHICLE = {
  id: vehicles.id,
  label: vehicles.label,
  plateNumber: vehicles.plateNumber,
  capacity: vehicles.capacity,
  currentLoad: vehicles.currentLoad,
  trackerId: vehicles.trackerId,
  isActive: vehicles.isActive,
  createdAt: vehicles.createdAt,
};

/** A route as the admin list shows it; stops and shape stay in GET /api/routes/:id. */
const ADMIN_ROUTE = {
  id: routes.id,
  shortName: routes.shortName,
  longName: routes.longName,
  type: routes.type,
  color: routes.color,
  isActive: routes.isActive,
};

@Injectable()
export class AdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly telemetry: TelemetryService,
  ) {}

  listVehicles() {
    return this.db.select(ADMIN_VEHICLE).from(vehicles).orderBy(asc(vehicles.label));
  }

  async createVehicle(fields: VehicleFields) {
    const [row] = await this.write(() =>
      this.db.insert(vehicles).values(fields).returning(ADMIN_VEHICLE),
    );
    return row;
  }

  async updateVehicle(id: string, fields: Partial<VehicleFields>) {
    const [row] = await this.write(() =>
      this.db.update(vehicles).set(fields).where(eq(vehicles.id, id)).returning(ADMIN_VEHICLE),
    );
    if (!row) throw new NotFoundException(`Vehicle ${id} not found`);
    return row;
  }

  /** All routes, also the ones switched off, which passengers no longer see. */
  listRoutes() {
    return this.db
      .select(ADMIN_ROUTE)
      .from(routes)
      .orderBy(asc(routes.type), asc(routes.shortName));
  }

  async updateRoute(id: string, fields: Partial<RouteFields>) {
    const [row] = await this.db
      .update(routes)
      .set(fields)
      .where(eq(routes.id, id))
      .returning(ADMIN_ROUTE);
    if (!row) throw new NotFoundException(`Route ${id} not found`);
    return row;
  }

  /**
   * Feedback newest first, with the line's number and the stop's name (FR8). Pages by
   * (created_at, id), so rows that arrive meanwhile or share a timestamp are never skipped or
   * shown twice.
   */
  async listFeedback(q: FeedbackQuery) {
    const rows = await this.db
      .select({
        id: feedback.id,
        category: feedback.category,
        comment: feedback.comment,
        status: feedback.status,
        createdAt: feedback.createdAt,
        updatedAt: feedback.updatedAt,
        routeId: feedback.routeId,
        routeShortName: routes.shortName,
        stopId: feedback.stopId,
        stopName: stops.name,
        cursorAt: sql<string>`${feedback.createdAt}::text`, // full microseconds for the cursor
      })
      .from(feedback)
      .leftJoin(routes, eq(routes.id, feedback.routeId))
      .leftJoin(stops, eq(stops.id, feedback.stopId))
      .where(
        and(
          q.status ? eq(feedback.status, q.status) : undefined,
          q.routeId ? eq(feedback.routeId, q.routeId) : undefined,
          q.before
            ? sql`(${feedback.createdAt}, ${feedback.id}) < (${q.before.createdAt}::timestamptz, ${q.before.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(feedback.createdAt), desc(feedback.id))
      .limit(q.limit + 1); // one extra row tells whether there is a next page

    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(({ cursorAt: _cursorAt, ...item }) => item),
      nextBefore:
        rows.length > q.limit && last
          ? encodeCursor({ createdAt: last.cursorAt, id: last.id })
          : null,
    };
  }

  async updateFeedbackStatus(id: string, status: FeedbackStatus) {
    const [row] = await this.db
      .update(feedback)
      .set({ status, updatedAt: sql`now()` }) // the column has no trigger; keep it honest here
      .where(eq(feedback.id, id))
      .returning({ id: feedback.id, status: feedback.status, updatedAt: feedback.updatedAt });
    if (!row) throw new NotFoundException(`Feedback ${id} not found`);
    return row;
  }

  /** Only a vehicle that never reported can go; its history feeds ETA and crowding. */
  async deleteVehicle(id: string) {
    const [row] = await this.write(() =>
      this.db.delete(vehicles).where(eq(vehicles.id, id)).returning({ id: vehicles.id }),
    );
    if (!row) throw new NotFoundException(`Vehicle ${id} not found`);
  }

  /**
   * Runs a change, turns database refusals into answers the admin can act on, and makes
   * telemetry reload the fleet, so a deactivated vehicle is refused from its next reading.
   */
  private async write<T>(query: () => Promise<T>): Promise<T> {
    try {
      return await query();
    } catch (err) {
      const { code, constraint } = pgError(err);
      if (code === '23505' && constraint && UNIQUE_FIELDS[constraint]) {
        throw new ConflictException(
          `Another vehicle already has this ${UNIQUE_FIELDS[constraint]}`,
        );
      }
      if (code === '23503') {
        throw new ConflictException(
          'This vehicle has trips or position history, so it cannot be deleted. Switch it off instead.',
        );
      }
      throw err;
    } finally {
      this.telemetry.invalidateLookups();
    }
  }
}
