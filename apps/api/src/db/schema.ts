/**
 * Database schema — derived from the SRS domain model (Figure 2.3).
 *
 * Deviations from the original class diagram (see docs/data-model.md):
 *  - Route ↔ Stop is many-to-many (via route_stops), because real stops are shared by many lines.
 *  - Passenger count is stored on each GPS log, so crowding history can be analysed later.
 *  - Added `users` and `feedback`, which the use cases need but the diagram did not show.
 */
import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------- custom PostGIS types ----------

/** LineString geometry in WGS84 (lon/lat). Read/written as WKT or via PostGIS functions. */
const lineString = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'geometry(LineString, 4326)';
  },
});

/** Point geometry in WGS84. Only used for spatial queries — read coordinates from lat/lon. */
const point = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'geometry(Point, 4326)';
  },
});

// ---------- enums ----------

export const routeType = pgEnum('route_type', ['bus', 'tram']);
export const tripStatus = pgEnum('trip_status', ['scheduled', 'active', 'completed', 'cancelled']);
export const userRole = pgEnum('user_role', ['admin', 'passenger']);
export const feedbackCategory = pgEnum('feedback_category', [
  'bug',
  'suggestion',
  'service',
  'other',
]);
export const feedbackStatus = pgEnum('feedback_status', ['open', 'in_review', 'resolved']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

// ---------- network: routes & stops ----------

export const routes = pgTable('routes', {
  /** GTFS route_id when imported, otherwise any unique string */
  id: text('id').primaryKey(),
  shortName: text('short_name').notNull(),
  longName: text('long_name'),
  type: routeType('type').notNull(),
  color: text('color'),
  startPoint: text('start_point'),
  endPoint: text('end_point'),
  totalDistanceM: real('total_distance_m'),
  geometry: lineString('geometry'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

export const stops = pgTable(
  'stops',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    lat: doublePrecision('lat').notNull(),
    lon: doublePrecision('lon').notNull(),
    /** Derived from lat/lon so the two can never drift apart; used for spatial queries. */
    location: point('location').generatedAlwaysAs(sql`ST_SetSRID(ST_MakePoint(lon, lat), 4326)`),
  },
  (t) => [index('stops_location_gist').using('gist', t.location)],
);

/** Ordered list of stops a route visits, per direction (0 = outbound, 1 = inbound). */
export const routeStops = pgTable(
  'route_stops',
  {
    routeId: text('route_id')
      .notNull()
      .references(() => routes.id, { onDelete: 'cascade' }),
    direction: smallint('direction').notNull().default(0),
    sequence: integer('sequence').notNull(),
    stopId: text('stop_id')
      .notNull()
      .references(() => stops.id),
  },
  (t) => [
    primaryKey({ columns: [t.routeId, t.direction, t.sequence] }),
    index('route_stops_stop_idx').on(t.stopId),
  ],
);

// ---------- fleet ----------

export const vehicles = pgTable('vehicles', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Human-friendly fleet number shown in the UI, e.g. "BUS-101" */
  label: text('label').notNull().unique(),
  plateNumber: text('plate_number').notNull().unique(),
  capacity: integer('capacity').notNull(),
  currentLoad: integer('current_load').notNull().default(0),
  /** Serial number of the on-board GPS tracker (UC006: must be unique) */
  trackerId: text('tracker_id').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

export const drivers = pgTable('drivers', {
  id: uuid('id').primaryKey().defaultRandom(),
  fullName: text('full_name').notNull(),
  licenseNo: text('license_no').notNull().unique(),
  createdAt: createdAt(),
});

export const trips = pgTable(
  'trips',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    routeId: text('route_id')
      .notNull()
      .references(() => routes.id),
    direction: smallint('direction').notNull().default(0),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id),
    driverId: uuid('driver_id').references(() => drivers.id),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }),
    status: tripStatus('status').notNull().default('scheduled'),
  },
  (t) => [index('trips_vehicle_status_idx').on(t.vehicleId, t.status)],
);

// ---------- telemetry ----------

export const gpsLogs = pgTable(
  'gps_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id),
    tripId: uuid('trip_id').references(() => trips.id),
    /** As reported by the device. Lets travel times be learned per route and direction (ETA). */
    routeId: text('route_id').references(() => routes.id),
    direction: smallint('direction'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    lat: doublePrecision('lat').notNull(),
    lon: doublePrecision('lon').notNull(),
    speedKmh: real('speed_kmh'),
    passengerCount: integer('passenger_count'),
  },
  (t) => [
    index('gps_logs_vehicle_time_idx').on(t.vehicleId, t.recordedAt.desc()),
    index('gps_logs_route_direction_time_idx').on(t.routeId, t.direction, t.recordedAt),
  ],
);

// ---------- users & feedback ----------

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRole('role').notNull().default('passenger'),
  createdAt: createdAt(),
});

export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    category: feedbackCategory('category').notNull(),
    comment: text('comment').notNull(),
    /** Optional: which line and stop the passenger means. Kept if the line or stop goes away. */
    routeId: text('route_id').references(() => routes.id, { onDelete: 'set null' }),
    stopId: text('stop_id').references(() => stops.id, { onDelete: 'set null' }),
    status: feedbackStatus('status').notNull().default('open'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // The admin list is newest first and pages by created_at
  (t) => [index('feedback_created_idx').on(t.createdAt.desc())],
);
