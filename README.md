# Real-Time Transit Tracker

Live bus & tram tracking for Potsdam: see where every vehicle is right now, when it will reach your
stop, and how crowded it is.

[![CI](https://github.com/MaybeIceloveU2/realtime-transit-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/MaybeIceloveU2/realtime-transit-tracker/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License](https://img.shields.io/badge/license-MIT-green)

> **Status: week 1 of 8 — foundation.** Database, GTFS import and API skeleton are done.
> The live map arrives in week 2–3. See the [roadmap](#roadmap).

This started as a team requirements project (SRS + proposal) in my Software Engineering course at
the University of Europe for Applied Sciences. I'm now building it solo, end to end, as a portfolio
project. The original requirements and the changes I made to them are in
[`docs/requirements.md`](docs/requirements.md).

## Features

|     | Feature                                          | Use case     | Status                |
| --- | ------------------------------------------------ | ------------ | --------------------- |
| 🗺️  | Live vehicle positions on a map                  | UC004        | week 2–3              |
| 📡  | Vehicle telemetry ingest (GPS + passenger count) | UC005        | week 2                |
| ⏱️  | Estimated time of arrival per stop               | UC002        | week 4                |
| 👥  | Crowding indicator (green / yellow / red)        | UC003        | week 4                |
| 🚌  | Admin: manage fleet                              | UC006        | week 5                |
| 🛤️  | Admin: manage routes & schedules (GTFS import)   | UC008        | ✅ import · UI week 5 |
| 💬  | Passenger feedback + admin review                | UC001, UC007 | week 6                |

## Architecture

```mermaid
flowchart LR
    SIM[Vehicle simulator<br/>replaces GPS tracker + counting sensor] -- GPS + count --> API
    GTFS[(GTFS feed<br/>VBB / sample)] -- import script --> DB
    API[NestJS API] -- history --> DB[(PostgreSQL + PostGIS)]
    API -- latest position --> REDIS[(Redis)]
    API -- WebSocket --> WEB[React PWA<br/>passenger + admin]
```

- **No real hardware.** The SRS assumes GPS trackers and passenger-counting sensors on each vehicle.
  A simulator drives virtual vehicles along real routes and sends the same data instead.
- **Real network data.** Routes and stops come from GTFS — the open timetable format published by
  VBB (Berlin-Brandenburg). A small Potsdam sample feed is bundled so everything runs offline.
- **Two stores, two jobs.** PostgreSQL keeps the full GPS history; Redis keeps only each vehicle's
  latest position so the live map never queries the history table.

## Tech stack

| Layer            | Choice                                                   | Why                                                                              |
| ---------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| API              | NestJS 12, TypeScript (strict, ESM)                      | Modular structure maps to the SRS's 4 modules; first-class WebSockets            |
| Database         | PostgreSQL 16 + PostGIS 3.4                              | Relational (SRS §2.1.3) plus spatial queries: distance along route, nearest stop |
| ORM / migrations | Drizzle ORM                                              | SQL-first, typed, plain `.sql` migrations that are easy to review                |
| Cache            | Redis 7                                                  | Latest vehicle positions with sub-millisecond reads                              |
| Frontend         | React + Vite + MapLibre _(week 2)_                       | Free map tiles, no API key, installable PWA                                      |
| Tooling          | Vitest, ESLint, Prettier, GitHub Actions, Docker Compose |                                                                                  |

## Getting started

**Requirements:** Node.js 20+ and Docker Desktop.

```bash
git clone https://github.com/MaybeIceloveU2/realtime-transit-tracker.git
cd realtime-transit-tracker
npm install

cp .env.example apps/api/.env      # then set ADMIN_PASSWORD
npm run db:up                      # start PostgreSQL/PostGIS + Redis in Docker
npm run db:migrate                 # create tables
npm run gtfs:import                # load the bundled Potsdam sample routes
npm run db:seed                    # demo vehicles, drivers, admin account
npm run dev:api                    # http://localhost:3000/health
```

Or run the whole stack in containers (migrations run on startup):

```bash
docker compose up --build
```

`GET /health` should return:

```json
{ "status": "ok", "dependencies": { "database": "up", "postgis": "3.4.x", "redis": "up" } }
```

### Importing the full VBB feed

1. Download the GTFS zip from VBB's
   [open data page](https://unternehmen.vbb.de/en/digital-services/datasets) and unzip it into
   `data/gtfs/` (git-ignored — it's several hundred MB).
2. Run `npm run gtfs:import -- --dir ../../data/gtfs`

By default only bus and tram lines that mostly run inside Potsdam are imported. Use another area
with `--bbox minLat,minLon,maxLat,maxLon`. The importer streams the files, so memory stays low even
for the full feed, and it can be re-run safely.

## Scripts

| Command (repo root)               | What it does                      |
| --------------------------------- | --------------------------------- |
| `npm run dev:api`                 | API in watch mode                 |
| `npm run db:up`                   | Start Postgres + Redis containers |
| `npm run db:migrate`              | Apply SQL migrations              |
| `npm run gtfs:import`             | Import routes/stops from GTFS     |
| `npm run db:seed`                 | Demo fleet + admin user           |
| `npm test -w apps/api`            | Unit tests                        |
| `npm run lint` / `npm run format` | ESLint / Prettier                 |

## Project structure

```
apps/
  api/          NestJS API — src/db (schema), src/gtfs, src/health, scripts/, drizzle/ (migrations)
  web/          Passenger PWA + admin panel (week 2–3)
  simulator/    Virtual vehicles (week 2)
data/
  gtfs-sample/  Small demo feed for Potsdam
docs/           Requirements, data model, decisions
```

## Roadmap

- [x] **Week 1** — monorepo, Docker, schema, GTFS import, seed, CI
- [ ] **Week 2–3** — simulator → telemetry ingest → live map over WebSocket
- [ ] **Week 4** — ETA + crowding
- [ ] **Week 5** — auth (role-based) + admin fleet/route management
- [ ] **Week 6** — feedback flow
- [ ] **Week 7** — integration tests, load test for the 5-second update target
- [ ] **Week 8** — deploy, demo GIF, write-up

## Docs

- [Requirements & changes from the original SRS](docs/requirements.md)
- [Data model](docs/data-model.md)
- [Architecture decisions](docs/decisions.md)

## License

MIT © Puwat Konganan
