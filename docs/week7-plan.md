# Week 7: load test for the 5-second update target (NFR1.1)

**Goal:** show with numbers that the live map stays within 5 seconds when many vehicles report and
many passengers watch at once, and find the load where it stops doing so.

**Done when:** `npm run load:test` runs a chosen load against a local API, prints the delay from
"server received the reading" to "viewer got it" (median, p95, p99, max) and exits non-zero when
p95 is over 5 s; the target load passes; the README records the numbers, the machine and the
breaking point; NFR1.1 in `docs/requirements.md` points to them.

**Status: done** (branch `feat/load-test`: the 3 planned commits plus one fix to the script). Two
changes from this plan: the script sends readings with `node:http` instead of `fetch` (ADR-014), and
an extra run at 3,000 viewers narrowed the breaking point. Results: README, section "Performance".

Baseline on 2027-01-01, `main` at `9e06dd9`: 222 unit tests (api 161, simulator 13, web 48) and
65 e2e tests pass (CI green on PR #4).

## 1. Facts about the current code that shape the design

1. **Every reading does four things** (`TelemetryService.ingest`): one `INSERT` into `gps_logs`,
   one Redis read of the previous state, one Redis Lua script (`setIfNewer`), then a Socket.IO
   `emit` to **every** connected viewer. When the passenger count changes it also runs an
   `UPDATE vehicles`.
2. **The fan-out is the heavy part.** 200 vehicles every 3 s is about 67 readings a second; with
   500 viewers that is about 33,000 messages a second leaving one Node process.
3. **Only known trackers are accepted.** The API looks up `tracker_id` in a fleet cache (30 s,
   forced reload at most every 2 s). The demo seed has 8 vehicles, so a load test must add its own
   vehicles first. `GET /api/telemetry/devices` forces a reload, so the script can wait until the
   API sees them.
4. **Leftovers would show up.** Live positions live in the Redis hash `live:vehicles`; the map
   hides an entry after 2 minutes but never deletes it. `gps_logs` rows feed the crowding history.
   Both must be removed after the test, and test vehicles cannot be deleted while they have
   `gps_logs` rows (foreign key, ADR-012).
5. **Each reading carries the server's receive time** (`receivedAt`, ISO string) in the pushed
   message. NFR1.1 says "within 5 s of the server receiving GPS data", so viewer receive time
   minus `receivedAt` is exactly the number the requirement asks for.
6. **A new viewer gets a snapshot** (`HVALS live:vehicles`) on connect. Hundreds connecting in the
   same millisecond test connection storms, not steady load, so viewers connect over a few seconds.
7. **The API has `socket.io-client`, `pg`, drizzle, `dotenv` and `tsx` already** (seed and import
   scripts use them). No new dependency is needed.
8. **Unit tests only run from `src/**/*.spec.ts`** (`apps/api/vitest.config.ts`); scripts have no
   tests yet.

## 2. Decisions, and why

| Decision            | Chosen                                                                                                                      | Rejected, and why                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Tool                | A Node script in `apps/api/scripts/` with `fetch` and `socket.io-client` (user decision, 2027-01-01)                        | k6: not installed, a separate binary, and speaks plain WebSocket, not Socket.IO. Artillery: a new dependency         |
| What is measured    | Viewer receive time − `receivedAt` (NFR1.1's wording); also POST send → viewer receive, and POST response time              | Only HTTP response time: says nothing about the map                                                                  |
| Pass rule           | p95 ≤ 5 s, under 1 % failed POSTs, under 1 % of messages missing at viewers                                                 | Max ≤ 5 s: one GC pause on a laptop fails the run; p95 is the usual service target                                   |
| Target load         | 200 vehicles every 3 s (the simulator's default interval), 500 viewers, 2 min after 15 s warm-up                            | Potsdam's real fleet size: not checked, so a round number that is safely above the 8 demo vehicles                   |
| Breaking point      | Two series, stopped at the first failure: viewers 500 → 1000 → 2000 → 4000 at 200 vehicles; vehicles 200 → 400 → 800 at 500 | One huge run: shows that it breaks, not where                                                                        |
| Load generator      | Viewers spread over `worker_threads`; the script reports its own event-loop delay and marks the run invalid if p99 > 100 ms | One thread for everything: the generator itself becomes the bottleneck and the numbers blame the API                 |
| Test vehicles       | Added straight into Postgres as `LOAD-0001…` (tracker `LOAD-GPS-0001…`), removed in `finally` and also before each run      | Through the admin API: needs an admin login in a script; the seed already writes to the DB the same way              |
| Cleanup order       | `gps_logs` of the test vehicles → `HDEL live:vehicles` → the vehicles                                                       | Leaving them: they would stay in the admin list, the crowding history and the live hash                              |
| Safety              | Refuses to run unless the API URL and `DATABASE_URL` point to `localhost` / `127.0.0.1`                                     | No guard: after week 8 one wrong `.env` would load-test and then delete rows on the deployed server                  |
| Where it runs       | Only on a developer machine, API started with `npm run build && npm start -w apps/api` (not watch mode)                     | In CI: shared runners swing too much for timings; watch mode adds a compiler to the measured machine                 |
| Readings            | Positions inside `POTSDAM_BBOX`, a real `routeId`, a passenger count that changes about every 5th reading                   | Fixed points and no count: skips the route check and the `UPDATE vehicles` path that real readings take              |
| If the target fails | Stop and report to the user before changing the API                                                                         | Adding the Socket.IO Redis adapter, batching or more processes straight away: a design change the user should choose |

## 3. The script

`npm run load:test -- --vehicles 200 --viewers 500 --interval 3 --duration 120`

1. Check the safety guard; read `DATABASE_URL`, `DEVICE_API_KEY` and `API_URL` from `apps/api/.env`.
2. Remove leftovers from an earlier run; insert the test vehicles; wait until
   `GET /api/telemetry/devices` lists them.
3. Start the viewer workers; each opens its share of Socket.IO connections to `/live`
   (`transports: ['websocket']`) over 5 s and records, per `vehicle:update` of a test vehicle, the
   two delays.
4. Start the vehicles, spread evenly over one interval so they do not all send in the
   same millisecond; measure POST response time and status.
5. After warm-up + duration: stop sending, wait 5 s for late messages, collect the workers'
   numbers, count missing messages (readings accepted as live × viewers − messages received).
6. Print one table (load, readings/s, messages/s, delays p50 / p95 / p99 / max, POST p95, failures,
   missing, generator event-loop p99, pass / fail / invalid) and exit 0 on pass, 1 on fail, 2 on
   invalid.
7. Clean up in `finally`, also on Ctrl-C.

Pure parts (percentiles, the pass rule, spreading start offsets, the safety guard) go in
`scripts/load-test.logic.ts` with unit tests; `vitest.config.ts` also includes
`scripts/**/*.spec.ts`.

## 4. Tests and checks

- **Unit:** percentile on empty, one, even and odd lists; pass / fail / invalid rule at the
  edges; start offsets stay inside the interval; the guard accepts `localhost`, `127.0.0.1`,
  `[::1]` and refuses other hosts.
- **Manual:** a small run (10 vehicles, 10 viewers, 20 s) shows no missing messages, then the
  target run, then the two series. After each run: no `LOAD-` vehicles, no `gps_logs` rows or
  `live:vehicles` entries of theirs.

## 5. Out of scope

Browser tests (user decision, 2027-01-01), running the load test in CI, scaling changes to the API
(Redis adapter, batching, several processes) unless the target fails and the user agrees, testing
over a real network or on the deployed server (week 8).

## 6. Commits

1. `docs: add week 7 plan for the load test`
2. `feat(api): load test script` (`npm run load:test`, test vehicles and cleanup, workers, unit
   tests for the pure parts)
3. `docs: record load test results` (README "Performance" section with the numbers, machine and
   breaking point; NFR1.1 in requirements; ADR-014 on the load test method; plan marked done)

Before each commit: `npm run lint && npm run format:check && npm test && npm run build`.
