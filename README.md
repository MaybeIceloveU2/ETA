# Real-Time Transit Tracker

Live bus & tram tracking for Potsdam: see where every vehicle is right now, when it will reach your
stop, and how crowded it is.

[![CI](https://github.com/MaybeIceloveU2/ETA/actions/workflows/ci.yml/badge.svg)](https://github.com/MaybeIceloveU2/ETA/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License](https://img.shields.io/badge/license-MIT-green)

> **Status: week 7 of 8 done — live map, ETA, crowding history, admin, feedback, load test.** Simulated vehicles report GPS and passenger counts,
> the API pushes them over WebSocket, and the map shows them moving in real time. Click a stop to
> see when the next vehicles arrive. Passengers can send feedback from the map. Admins log in at
> `/admin/` to manage the fleet and the lines and to review feedback.
> See the [roadmap](#roadmap).

![Live map: routes in line colours, stops as Haltestelle signs, vehicles with crowding rings and a list grouped by line](docs/images/live-map.png)

<sub>Screenshot taken without base-map tiles. With internet access the OpenStreetMap streets show underneath.</sub>

This started as a team requirements project (SRS + proposal) in my Software Engineering course at
the University of Europe for Applied Sciences. I'm now building it solo, end to end, as a portfolio
project. The original requirements and the changes I made to them are in
[`docs/requirements.md`](docs/requirements.md).

## Features

|     | Feature                                           | Use case     | Status                       |
| --- | ------------------------------------------------- | ------------ | ---------------------------- |
| 🗺️  | Live vehicle positions on a map                   | UC004        | ✅                           |
| 📡  | Vehicle telemetry ingest (GPS + passenger count)  | UC005        | ✅                           |
| ⏱️  | Estimated time of arrival per stop                | UC002        | ✅                           |
| 👥  | Crowding indicator (seats / few seats / standing) | UC003        | ✅ live + history            |
| 🚌  | Admin: manage fleet                               | UC006        | ✅                           |
| 🛤️  | Admin: manage routes & schedules (GTFS import)    | UC008        | ✅ routes · timetables later |
| 💬  | Passenger feedback + admin review                 | UC001, UC007 | ✅                           |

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
git clone https://github.com/MaybeIceloveU2/ETA.git realtime-transit-tracker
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
npm run sim                        # simulated vehicles (real time)
npm run dev:web                    # map on http://localhost:5173, admin on /admin/
```

Log in to the admin with `ADMIN_EMAIL` and `ADMIN_PASSWORD` from your `.env` (the seed created that
account).

Or run the backend in containers (migrations run on startup; add `--profile demo` to also start
the simulator):

```bash
docker compose --profile demo up --build
```

Keep the simulator at real time when you look at arrival times. `--speed 3` moves vehicles three
times faster while their timestamps stay in real time, so they arrive in a third of the predicted
time.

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

| Method & path                                   | What it returns                                                            |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /health`                                   | Status of the API, database, PostGIS and Redis                             |
| `GET /api/routes`                               | Active routes with GeoJSON geometry                                        |
| `GET /api/routes/:id`                           | One route with its ordered stops per direction                             |
| `GET /api/stops`                                | Every stop on an active route                                              |
| `GET /api/stops/nearest?lat=&lon=&limit=`       | Closest stops with distance in metres (PostGIS KNN)                        |
| `GET /api/stops/:id/arrivals?limit=`            | Next vehicles at a stop with ETA in seconds (limit 1–20, default 5)        |
| `GET /api/routes/:id/crowding?direction=&days=` | Usual occupancy per hour (Berlin time) over the last 1–90 days, default 28 |
| `GET /api/vehicles`                             | Fleet list (no plates or tracker ids)                                      |
| `GET /api/vehicles/live`                        | Every vehicle on the road right now                                        |
| `POST /api/telemetry`                           | One GPS + passenger-count reading. Needs the `x-device-key` header         |
| `POST /api/auth/login` `{ email, password }`    | 204 and a session cookie; 401 wrong email or password; 429 after 5 tries   |
| `POST /api/auth/logout`                         | Ends the session on the server                                             |
| `GET /api/auth/me`                              | Who is logged in, or 401                                                   |
| `GET /api/admin/vehicles`                       | Admin: whole fleet with plate, tracker id, current load                    |
| `POST /api/admin/vehicles`                      | Admin: add a vehicle; 409 names a duplicate field                          |
| `PATCH /api/admin/vehicles/:id`                 | Admin: change any field; `isActive: false` switches it off at once         |
| `DELETE /api/admin/vehicles/:id`                | Admin: only a vehicle that never reported; otherwise 409                   |
| `GET /api/admin/routes`                         | Admin: every route, also hidden ones                                       |
| `PATCH /api/admin/routes/:id`                   | Admin: `shortName`, `longName`, `color`, `isActive`                        |
| `POST /api/feedback`                            | Anyone: `{ category, comment, routeId?, stopId? }`; 201; 429 when too many |
| `GET /api/admin/feedback?status=&routeId=`      | Admin: newest first, up to 100; `before=` cursor gives the next page       |
| `PATCH /api/admin/feedback/:id` `{ status }`    | Admin: `open`, `in_review` or `resolved`; 404 unknown id                   |

Every `/api/admin` endpoint answers 401 without a session and 403 for a non-admin account. Its POST
and PATCH requests, and `POST /api/feedback`, must send JSON (415 otherwise).
| WebSocket `/live` | `vehicles:snapshot` on connect, then `vehicle:update` per reading |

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
| `npm run eval:eta`                | Measure ETA accuracy (simulated)  |
| `npm run load:test`               | Load test against the local API   |
| `npm run lint` / `npm run format` | ESLint / Prettier                 |

## Project structure

```
apps/
  api/          NestJS API: src/db, src/network, src/telemetry, src/eta, src/gtfs, src/auth,
                src/admin, src/feedback, test/ (e2e), drizzle/
  web/          Passenger map (React + MapLibre) and the admin at /admin/ (src/admin)
  simulator/    Virtual vehicles: driving model, passengers, telemetry client
data/
  gtfs-sample/  Small demo feed for Potsdam
docs/           Requirements, data model, decisions
```

## How arrival times are estimated

Each vehicle's position is placed on its route line (PostGIS, in metres, UTM 33N). Remaining
distance to the stop divided by an average speed of 25 km/h, stops included, gives the ETA. If
the vehicle is going the other way, the time to the end of the line plus a 68 s layover is added,
and the app shows "about … min". Within 30 m of the stop it says **At stop**, or **Leaving** once
the vehicle has moved past the stop.

Measured with `npm run eval:eta` (8 simulated vehicles, 4 h, 8 m GPS noise, three seeds):

| Vehicle                     | Mean error | 90th percentile |
| --------------------------- | ---------- | --------------- |
| Already heading to the stop | 15–17 s    | 31–38 s         |
| Coming after a turnaround   | 31–39 s    | 64–82 s         |

The simulator has no traffic, so real streets will be less accurate. Why this method and not
another is in [ADR-010](docs/decisions.md#adr-010-eta-from-distance-and-one-average-speed).

Known limits:

- Inbound trips reuse the outbound line, so a route whose directions take different streets is
  located on the wrong one.
- In the full VBB feed each platform can be its own stop, so one station shows only one direction.
- A line that crosses itself can place a vehicle on the wrong branch.

## Admin and login

The admin is a second page of the web app (`/admin/`), so passengers never download it and it
never loads the map. Logging in creates a random session token: the browser keeps it in an
`HttpOnly`, `SameSite=Strict` cookie, and Redis keeps only its hash, for 8 hours. Logging out
deletes it in Redis, so a copied cookie stops working at once. Why sessions and not JWT is in
[ADR-011](docs/decisions.md#adr-011-sessions-in-redis-behind-an-httponly-cookie).

- Wrong password and unknown email get the same answer and take the same time.
- 5 failed logins per account and address (IPv6: per /64) in 15 minutes answer 429.
- Vehicles with history are switched off, not deleted
  ([ADR-012](docs/decisions.md#adr-012-switch-vehicles-off-instead-of-deleting-them)). A
  switched-off vehicle is refused from its next reading.

Known limits:

- The admin and `/api` must be on one origin (the Vite proxy in dev, one reverse proxy in
  production), and production needs HTTPS: the cookie is `Secure` when `NODE_ENV=production`.
- There is no cap per account across many addresses yet; add a slowdown before the admin faces the
  internet.
- Running `npm run gtfs:import` again puts back the feed's line names and colours. Hidden lines
  stay hidden.
- A switched-off vehicle stays on the live map until its last position is 2 minutes old.
- A hidden line can still appear on a stop's arrival board while a vehicle reports on it.
- Timetables are not stored yet, so FR7's "schedules" part is open.

## Passenger feedback

The **Feedback** button in the vehicle panel opens a short form: a category, a message of 3–1000
characters, and, if a vehicle or stop is selected, a tick box to attach its line or stop. Nobody
logs in and no name or email is asked, so nothing personal is stored; the database also keeps no IP
address. Admins read the messages in the **Feedback** tab of `/admin/`, filter by status and line,
and move each one between open, in review and resolved. Why anonymous, and how spam is held off, is
in [ADR-013](docs/decisions.md#adr-013-anonymous-feedback-with-limits-in-redis).

- 5 messages per address (IPv6: per /64) and 20 per IPv6 /48 in 10 minutes, and 300 per hour for
  everyone together; then 429. A message with bad fields is refused before it is counted.
- The browser may only call the API from another site when `CORS_ORIGINS` names it. Empty (the
  default) allows none, so another website cannot post feedback in a visitor's name.

Known limits:

- The API does not trust a reverse proxy yet (`trust proxy`, week 8). Behind one, every passenger
  shares the proxy's address, so the 5-per-address limit acts like one limit for everyone.
- Someone who fills the 300 per hour blocks other passengers until the hour ends.
- Passengers get no answer, and messages are never deleted automatically.
- The admin list does not refresh by itself when new feedback arrives.

## Performance

NFR1.1 asks that the map shows a reading within 5 s of the server receiving it. `npm run load:test`
checks that under load: it adds test vehicles, sends their readings every 3 s, opens pretend map
viewers over Socket.IO, and measures the time from the server receiving a reading to a viewer
getting it. A run passes when 95 % of messages arrive within 5 s and under 1 % fail or go missing.
Afterwards it deletes the test vehicles and their data. How and why:
[ADR-014](docs/decisions.md#adr-014-load-test-with-a-local-node-script).

```bash
npm run build && npm start -w apps/api        # built API, not watch mode
npm run load:test -- --vehicles 200 --viewers 500
```

Measured on 2027-01-01: Apple M4 Pro (12 cores, 24 GB), Node 24.15, one API process, Postgres 16
and Redis 7 in Docker, load generator on the same machine. 2 minutes measured per run after 15 s
warm-up; every vehicle reports every 3 s.

| Vehicles | Viewers | Messages/s |      p50 |      p95 |      p99 | Failed POSTs | API CPU | Result   |
| -------: | ------: | ---------: | -------: | -------: | -------: | -----------: | ------: | -------- |
|      200 |     500 |     33,333 |     6 ms |     9 ms |    11 ms |            0 |       – | pass     |
|      200 |   1,000 |     66,667 |     6 ms |    10 ms |    12 ms |            0 |       – | pass     |
|      200 |   2,000 |    133,333 |    23 ms |    35 ms |    41 ms |            0 |       – | pass     |
|      200 |   3,000 |    199,975 |   203 ms |   361 ms |   429 ms |    1 / 8,000 |    101% | pass     |
|      200 |   4,000 |    256,433 | 5,748 ms | 9,323 ms | 9,696 ms |  753 / 8,000 |    100% | **fail** |
|      400 |     500 |     66,667 |     4 ms |     7 ms |     9 ms |            0 |     37% | pass     |
|      800 |     500 |    133,329 |     9 ms |    15 ms |    20 ms |            0 |     73% | pass     |

The target (200 vehicles, 500 viewers) passes with p95 9 ms. What limits the API is the number of
messages it sends out, vehicles × viewers, because every reading goes to every viewer. Up to about
130,000 messages a second the delay stays in tens of milliseconds; near 200,000 the one CPU core a
Node process uses is full and delays reach a few hundred milliseconds; above that messages queue up
and the delay keeps growing until POSTs time out. The vehicle count alone costs little: 800 vehicles
with 500 viewers used 73 % of a core.

Known limits:

- Everything ran on one machine with no real network, so phones on mobile data would see more
  delay, while the API had to share the CPU with the load generator.
- API CPU is one `ps` sample 80 s into the run, taken only for the last four runs.
- In the failed run, POSTs that timed out were still processed by the server, so viewers got more
  messages than the script expected; the p95 and the failed POSTs decide that run.
- If the real fleet and audience outgrow one process, the next steps are sending each viewer only
  the vehicles in its map area, grouping updates into one message per second, or several API
  processes with the Socket.IO Redis adapter. None is built yet.

## Roadmap

- [x] **Week 1** — monorepo, Docker, schema, GTFS import, seed, CI
- [x] **Week 2–3** — simulator → telemetry ingest → live map over WebSocket
- [x] **Week 4** — ETA + crowding history
- [x] **Week 5** — auth (role-based) + admin fleet/route management
- [x] **Week 6** — feedback flow
- [x] **Week 7** — load test for the 5-second update target (integration tests: the e2e suite)
- [ ] **Week 8** — deploy, demo GIF, write-up

## Docs

- [Requirements & changes from the original SRS](docs/requirements.md)
- [Data model](docs/data-model.md)
- [Architecture decisions](docs/decisions.md)
- Plans: [week 4 (ETA)](docs/eta-week4-plan.md), [week 5 (admin)](docs/week5-plan.md),
  [week 6 (feedback)](docs/week6-plan.md), [week 7 (load test)](docs/week7-plan.md)

## License

MIT © Puwat Konganan
