# Architecture decisions

Short records of choices that shaped the project — useful for reviewers, and for future me.

## ADR-001: TypeScript everywhere

**Decision:** API, simulator and frontend all use TypeScript in one npm-workspaces monorepo.
**Why:** one language and toolchain for a solo developer; shared types between API and UI later.
**Trade-off:** Java/Spring is more common in German enterprise jobs.

## ADR-002: PostgreSQL + PostGIS instead of a plain relational DB

**Decision:** use PostGIS for coordinates and route geometry.
**Why:** ETA needs "how far along the route is the vehicle" and the UI needs "nearest stop" —
both are one SQL function in PostGIS (`ST_LineLocatePoint`, `<->` KNN) instead of custom maths.

## ADR-003: Drizzle ORM instead of Prisma

**Decision:** Drizzle with plain SQL migration files.
**Why:** PostGIS types are first-class in raw SQL, migrations are readable `.sql`, and there is no
separate engine binary to download (simpler CI and Docker builds).
**Trade-off:** smaller ecosystem than Prisma.

## ADR-004: Simulate vehicles instead of real hardware

**Decision:** a simulator replaces the GPS tracker and passenger-counting sensor from the SRS.
**Why:** no hardware is available. The simulator will send exactly the message a real device would,
so a real device (or the VBB GTFS-Realtime feed) could replace it without API changes.

## ADR-005: Redis for latest positions

**Decision:** keep each vehicle's latest position in Redis; write full history to `gps_logs`.
**Why:** the live map reads every few seconds for all vehicles. Serving it from Redis keeps the
5-second update target (NFR1.1) independent of how large the history table grows.
