/**
 * Seeds demo fleet data and the first admin account. Safe to run repeatedly.
 * Usage: npm run db:seed
 *
 * Routes and stops are NOT seeded here — they come from GTFS (npm run gtfs:import).
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { drivers, users, vehicles } from '../src/db/schema.js';

const DEMO_VEHICLES: Array<typeof vehicles.$inferInsert> = [
  { label: 'TRAM-201', plateNumber: 'P-TR 201', capacity: 180, trackerId: 'GPS-TR-0201' },
  { label: 'TRAM-202', plateNumber: 'P-TR 202', capacity: 180, trackerId: 'GPS-TR-0202' },
  { label: 'TRAM-203', plateNumber: 'P-TR 203', capacity: 180, trackerId: 'GPS-TR-0203' },
  { label: 'BUS-101', plateNumber: 'P-BU 101', capacity: 80, trackerId: 'GPS-BU-0101' },
  { label: 'BUS-102', plateNumber: 'P-BU 102', capacity: 80, trackerId: 'GPS-BU-0102' },
  { label: 'BUS-103', plateNumber: 'P-BU 103', capacity: 80, trackerId: 'GPS-BU-0103' },
  { label: 'BUS-104', plateNumber: 'P-BU 104', capacity: 60, trackerId: 'GPS-BU-0104' },
  { label: 'BUS-105', plateNumber: 'P-BU 105', capacity: 60, trackerId: 'GPS-BU-0105' },
];

// Fictional people — demo data only
const DEMO_DRIVERS: Array<typeof drivers.$inferInsert> = [
  { fullName: 'Anna Becker', licenseNo: 'DL-DEMO-001' },
  { fullName: 'Jonas Weber', licenseNo: 'DL-DEMO-002' },
  { fullName: 'Lena Fischer', licenseNo: 'DL-DEMO-003' },
  { fullName: 'Tim Schulz', licenseNo: 'DL-DEMO-004' },
  { fullName: 'Mia Wagner', licenseNo: 'DL-DEMO-005' },
];

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (copy .env.example to apps/api/.env)');

  const adminEmail = process.env.ADMIN_EMAIL ?? 'admin@example.com';
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword || adminPassword.length < 8) {
    throw new Error('Set ADMIN_PASSWORD (at least 8 characters) in your .env before seeding');
  }

  const pool = new pg.Pool({ connectionString: url });
  const db = drizzle(pool);
  try {
    const insertedVehicles = await db
      .insert(vehicles)
      .values(DEMO_VEHICLES)
      .onConflictDoNothing()
      .returning({ id: vehicles.id });

    const insertedDrivers = await db
      .insert(drivers)
      .values(DEMO_DRIVERS)
      .onConflictDoNothing()
      .returning({ id: drivers.id });

    const insertedAdmin = await db
      .insert(users)
      .values({
        email: adminEmail,
        passwordHash: await bcrypt.hash(adminPassword, 12),
        role: 'admin',
      })
      .onConflictDoNothing()
      .returning({ id: users.id });

    console.log(
      `✔ seed done: +${insertedVehicles.length} vehicles, +${insertedDrivers.length} drivers, ` +
        `${insertedAdmin.length ? `admin ${adminEmail} created` : 'admin already exists'}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
