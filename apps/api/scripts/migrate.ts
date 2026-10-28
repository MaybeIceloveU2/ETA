/**
 * Applies all pending SQL migrations in ./drizzle to the database in DATABASE_URL.
 * Usage: npm run db:migrate
 */
import 'dotenv/config';
import { runMigrations } from '../src/db/migrate.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set (copy .env.example to apps/api/.env)');

await runMigrations(url);
console.log('✔ migrations applied');
