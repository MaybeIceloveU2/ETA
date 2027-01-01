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

## ADR-006: Socket.IO for pushing positions

**Decision:** the API broadcasts every accepted reading on a Socket.IO namespace (`/live`); a new
client gets a snapshot of all vehicles first.
**Why:** push keeps the map inside the 5-second target without each phone polling. Socket.IO adds
automatic reconnects and a long-polling fallback for networks that block WebSockets.
**Trade-off:** one API instance for now. Several instances would need the Socket.IO Redis adapter
so every instance sees every update.

## ADR-007: Newest reading wins, checked inside Redis

**Decision:** the latest position is written with a small Lua script that compares timestamps
and only overwrites an older value.
**Why:** devices on mobile networks deliver late or out of order. A read-then-write in Node would
race when two readings for the same vehicle arrive together; the script runs atomically.

## ADR-008: One shared device key for now

**Decision:** telemetry needs an `x-device-key` header equal to `DEVICE_API_KEY`.
**Why:** enough to keep the public from posting fake positions in a demo.
**Trade-off:** one leaked key exposes every device. Production would give each tracker its own
credential (or mTLS) and rotate them.

## ADR-009: MapLibre with OpenFreeMap tiles

**Decision:** MapLibre GL JS 6 with the free OpenFreeMap "positron" style; plain background
fallback if tiles cannot load.
**Why:** open source, no API key or billing account, and vector tiles keep the base map quiet so
line colours and crowding stand out. The fallback keeps the app usable on blocked networks.

## ADR-010: ETA from distance and one average speed

**Decision:** ETA = remaining distance along the route / 25 km/h (average speed including stops),
minus the age of the reading. A vehicle going the other way gets time to the end of the line plus
a 68 s layover, shown as approximate. Within 30 m of the stop it shows At stop, or Leaving once it
has passed the stop.

**Why:** three methods were compared on the simulator (8 vehicles, 4 h, 8 m GPS noise, three
seeds, arrivals within 30 min):

| Method                                                      | Mean error | 90th percentile |
| ----------------------------------------------------------- | ---------- | --------------- |
| Remaining distance / current speed                          | 225–230 s  | 782–787 s       |
| Remaining distance / one calibrated average speed per route | 17–21 s    | 36–44 s         |
| Median time per segment + stop time, from history           | 13–19 s    | 32–43 s         |

Current speed fails because a vehicle waiting at a stop reports 0 km/h. History gains only 2–4 s,
because the simulator has no traffic, so it is not worth the extra tables yet. `gps_logs` now
stores route and direction, so the history needed to try it on real data is being collected.

Positions are measured in metres after transforming to EPSG:25833 (UTM 33N). Measured in degrees,
a stop on the sample feed was 210 m out of place.

The 30 m stop area came from the evaluation: 0.3 % of predictions said "Now" for a vehicle that had
just left. With the area, the mean error for approaching vehicles fell from 21 s to 17 s and the
outliers over 2 min fell from 233 to 2 of 73,834.

**Result (`npm run eval:eta`, seeds 1–3):** approaching 15–17 s mean, 31–38 s p90; after a
turnaround 31–39 s mean, 64–82 s p90. The script fails if the means exceed 30 s and 60 s.

**Trade-off:** one speed for every street and hour. Rush hour and traffic lights are invisible to
it, and no real data has been measured yet. Segment history (phase 2 of the plan) is the next step
once real traces exist.

## ADR-011: Sessions in Redis behind an HttpOnly cookie

**Decision:** logging in creates a random 32-byte token. The browser keeps it in a cookie that is
`HttpOnly`, `SameSite=Strict`, `Path=/api` and `Secure` in production. Redis stores
`session:<sha256(token)>` with the user id and role for 8 hours. POST and PATCH requests to
`/api/auth` and `/api/admin` only accept `Content-Type: application/json`.

**Why:**

- Logout and taking an account away work at once: the server deletes the session. A JWT stays
  valid until it expires unless a revocation list is added, which is a session store again.
- Page scripts cannot read an `HttpOnly` cookie, so an injected script cannot steal the login, as
  it could from `localStorage`.
- `SameSite=Strict` plus JSON-only changes block cross-site request forgery: another site cannot
  send the cookie, and a plain HTML form cannot send JSON.
- Redis is already there for live positions; storing a hash means a leaked Redis dump holds no
  usable tokens.

**Trade-off:** one Redis read per admin request, and the admin must be on the same origin as the
API. Logins are limited to 5 failures per account and address in 15 minutes, counted atomically
before the password check; there is no account-wide cap yet, because a lockout there would let
anyone lock the admin out.

## ADR-012: Switch vehicles off instead of deleting them

**Decision:** `DELETE /api/admin/vehicles/:id` only removes a vehicle that never reported. One with
trips or GPS history gets 409, and the admin switches it off (`isActive: false`) instead.

**Why:** that history is what ETA and crowding learn from. Cascading the delete would erase it;
keeping the foreign keys lets Postgres refuse the delete in the same statement, so no check can be
raced. Switching off also clears the telemetry fleet cache, so the tracker is refused from its
next reading.

**Trade-off:** switched-off vehicles stay in the table and in the admin list.

## ADR-013: Anonymous feedback with limits in Redis

**Decision:** anyone can send feedback without an account. The API stores the category, the
message, an optional line and stop, the status and two times, and no IP address. Redis counts
messages per address (IPv6: per /64) and per IPv6 /48 in a 10-minute window, and all messages per
clock hour. CORS is closed unless `CORS_ORIGINS` names the web app.

**Why:**

- Passengers have no accounts, and asking for an email brings GDPR duties (consent, deletion,
  storage limits) for a form that gives no reply anyway.
- An open form gets filled by bots. A counter in Redis, which is already there, stops that without
  a CAPTCHA service or a worse form. The address lives only in the counter key and is gone when
  the window ends.
- The /48 count stops one IPv6 network from cycling through its /64s; the hourly cap stops a
  botnet from filling the table.
- With CORS closed, another website cannot make a visitor's browser post feedback in their name.
- The line and stop are foreign keys with `on delete set null`, so an unknown id is refused in the
  same insert (no extra SELECT, no race) and deleting a line later keeps the message.

**Trade-off:** behind a reverse proxy the per-address limit needs `trust proxy` (week 8). Whoever
fills the hourly cap blocks everyone else until the hour ends, which is the price of keeping the
table small. Passengers cannot get an answer.

## ADR-014: Load test with a local Node script

**Decision:** the load test is a Node script (`npm run load:test`) that uses `node:http` and
`socket.io-client`, runs only against an API, Postgres and Redis on the same machine, and judges a
run by the p95 delay from the server receiving a reading to a viewer getting it. Viewers run in
worker threads, and a run whose own event loop lags over 100 ms counts as invalid. It is not part
of CI.

**Why:**

- The live map speaks Socket.IO, which k6 does not without extensions; the script reuses
  libraries the API already has, so nothing new is installed.
- NFR1.1 is about the map, so the measured delay ends at a viewer, not at the HTTP response.
- p95 is the usual target for a service; one garbage-collection pause on a laptop should not fail
  the run, but a slow tail of 1 in 20 messages should.
- A load generator that cannot keep up makes the server look slow; checking its own lag keeps the
  blame honest.
- The script writes and deletes rows, so it refuses any host other than this machine. Shared CI
  runners vary too much for timings.
- `fetch` in Node 24 threw an uncaught error on macOS when the overloaded API closed a keep-alive
  connection; `node:http` reports it as a normal request error.

**Result:** the target load passes with p95 9 ms; one API process holds the 5 s target up to about
200,000 messages a second (3,000 viewers at 200 vehicles) and fails at 4,000 viewers, where its
one CPU core is full. The broadcast to every viewer is the limit; it stays until real numbers ask
for a change (README, Performance).

**Trade-off:** one machine with no real network gives optimistic network delay and pessimistic CPU,
so the numbers show where the limit is, not what phones in Potsdam would see.
