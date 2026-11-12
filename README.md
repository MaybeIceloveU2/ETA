# Real-Time Transit Tracker

Live bus & tram tracking for Potsdam: see where every vehicle is right now, when it will reach your
stop, and how crowded it is.

[![CI](https://github.com/MaybeIceloveU2/realtime-transit-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/MaybeIceloveU2/realtime-transit-tracker/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License](https://img.shields.io/badge/license-MIT-green)

> **Status: week 2–3 of 8 — live map.** Simulated vehicles report GPS and passenger counts,
> the API pushes them over WebSocket, and the map shows them moving in real time.
> ETA comes next. See the [roadmap](#roadmap).

![Live map: routes in line colours, stops as Haltestelle signs, vehicles with crowding rings and a list grouped by line](docs/images/live-map.png)

<sub>Screenshot taken without base-map tiles. With internet access the OpenStreetMap streets show underneath.</sub>

This started as a team requirements project (SRS + proposal) in my Software Engineering course at
the University of Europe for Applied Sciences. I'm now building it solo, end to end, as a portfolio
project. The original requirements and the changes I made to them are in
[`docs/requirements.md`](docs/requirements.md).

## Features

|     | Feature                                           | Use case     | Status                   |
| --- | ------------------------------------------------- | ------------ | ------------------------ |
| 🗺️  | Live vehicle positions on a map                   | UC004        | ✅                       |
| 📡  | Vehicle telemetry ingest (GPS + passenger count)  | UC005        | ✅                       |
| ⏱️  | Estimated time of arrival per stop                | UC002        | week 4                   |
| 👥  | Crowding indicator (seats / few seats / standing) | UC003        | ✅ live · history week 4 |
| 🚌  | Admin: manage fleet                               | UC006        | week 5                   |
| 🛤️  | Admin: manage routes & schedules (GTFS import)    | UC008        | ✅ import · UI week 5    |
| 💬  | Passenger feedback + admin review                 | UC001, UC007 | week 6                   |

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
- **Push, not polling.** Every accepted reading is broadcast on a Socket.IO channel. The
  end-to-end test measures the delay from HTTP request to WebSocket message: about 10 ms locally,
  well inside the 5-second requirement (NFR1.1).
- **Late messages can't move a vehicle backwards.** Mobile networks deliver out of order; Redis
  only accepts a reading newer than the stored one (an atomic Lua check). Late readings still go
  into the history table.

### How one GPS reading flows

```mermaid
sequenceDiagram
    participant D as Vehicle (simulator)
    participant A as API
    participant P as PostgreSQL
    participant R as Redis
    participant W as Passenger app
    D->>A: POST /api/telemetry (x-device-key)
    A->>A: validate, look up tracker
    A->>P: INSERT gps_logs
    A->>R: set latest position if newer
    A-->>W: WebSocket "vehicle:update"
    A-->>D: 202 Accepted
    W->>W: glide marker to new position
```

## Tech stack

| Layer            | Choice                                                   | Why                                                                              |
| ---------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| API              | NestJS 12, TypeScript (strict, ESM)                      | Modular structure maps to the SRS's 4 modules; first-class WebSockets            |
| Database         | PostgreSQL 16 + PostGIS 3.4                              | Relational (SRS §2.1.3) plus spatial queries: distance along route, nearest stop |
| ORM / migrations | Drizzle ORM                                              | SQL-first, typed, plain `.sql` migrations that are easy to review                |
| Cache            | Redis 7                                                  | Latest vehicle positions with sub-millisecond reads                              |
| Real-time        | Socket.IO                                                | Push to browsers with automatic reconnect                                        |
| Frontend         | React 19 + Vite + MapLibre 6                             | Vector map with free OpenFreeMap tiles, no API key                               |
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
```

Then, in three terminals:

```bash
npm run dev:api                    # API on http://localhost:3000
npm run sim -- --speed 3           # simulated vehicles (3× speed)
npm run dev:web                    # map on http://localhost:5173
```

Or run the backend in containers (migrations run on startup; add `--profile demo` to also start
the simulator):

```bash
docker compose --profile demo up --build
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

## API

| Method & path                             | What it returns                                                    |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `GET /health`                             | Status of the API, database, PostGIS and Redis                     |
| `GET /api/routes`                         | Active routes with GeoJSON geometry                                |
| `GET /api/routes/:id`                     | One route with its ordered stops per direction                     |
| `GET /api/stops`                          | Every stop on an active route                                      |
| `GET /api/stops/nearest?lat=&lon=&limit=` | Closest stops with distance in metres (PostGIS KNN)                |
| `GET /api/vehicles`                       | Fleet list                                                         |
| `GET /api/vehicles/live`                  | Every vehicle on the road right now                                |
| `POST /api/telemetry`                     | One GPS + passenger-count reading. Needs the `x-device-key` header |
| WebSocket `/live`                         | `vehicles:snapshot` on connect, then `vehicle:update` per reading  |

## Scripts

| Command (repo root)               | What it does                      |
| --------------------------------- | --------------------------------- |
| `npm run dev:api`                 | API in watch mode                 |
| `npm run dev:web`                 | Map app (Vite) on port 5173       |
| `npm run sim`                     | Start simulated vehicles          |
| `npm run db:up`                   | Start Postgres + Redis containers |
| `npm run db:migrate`              | Apply SQL migrations              |
| `npm run gtfs:import`             | Import routes/stops from GTFS     |
| `npm run db:seed`                 | Demo fleet + admin user           |
| `npm test`                        | Unit tests of every app           |
| `npm run test:e2e -w apps/api`    | End-to-end tests (needs DB+Redis) |
| `npm run lint` / `npm run format` | ESLint / Prettier                 |

## Project structure

```
apps/
  api/          NestJS API: src/db, src/network, src/telemetry, src/gtfs, test/ (e2e), drizzle/
  web/          Passenger map (React + MapLibre); admin panel comes in week 5
  simulator/    Virtual vehicles: driving model, passengers, telemetry client
data/
  gtfs-sample/  Small demo feed for Potsdam
docs/           Requirements, data model, decisions
```

## Roadmap

- [x] **Week 1** — monorepo, Docker, schema, GTFS import, seed, CI
- [x] **Week 2–3** — simulator → telemetry ingest → live map over WebSocket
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
