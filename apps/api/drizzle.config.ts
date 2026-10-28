import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://transit:transit@localhost:5432/transit',
  },
  // PostGIS creates its own tables/views — keep drizzle-kit away from them
  extensionsFilters: ['postgis'],
  strict: true,
  verbose: true,
});
