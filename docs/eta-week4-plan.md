# Week 4: ETA per stop (FR2 / UC002)

Implementation brief for Claude Code. Save as `docs/eta-week4-plan.md` in the repo.

**Goal:** a passenger clicks a stop and sees the next vehicles, with minutes and crowding.

**Done when:** `GET /api/stops/:id/arrivals` returns correct ETAs in under 2 s (NFR1.2), the web app shows them one click after opening the map, and an evaluation script reports the measured error.

Baseline checked on 2026-12-31 at the last commit of `transit-week2.bundle`: 56 unit tests and 5 e2e tests pass.

## 1. Facts about the current code that shape the design

1. **`LiveVehicle` in Redis already has** `routeId`, `direction`, `lat`, `lon`, `speedKmh`, `crowding` and `recordedAt`. Phase 1 needs no new telemetry fields.
2. **`gps_logs` does not store route or direction,** and `trip_id` is never filled. History recorded so far cannot be used to learn travel times. Phase 1 adds the columns so usable data starts accumulating now.
3. **A route has one geometry, the outbound one.** For direction 1, distance travelled = `total_distance_m - distance along the outbound line`. The simulator does the same.
4. **Do not call `ST_LineLocatePoint` on the raw SRID 4326 geometry.** It measures in degrees, and a degree of longitude at 52° N is about 0.61 of a degree of latitude. On the sample feed this puts stops up to 210 m out of place (Rote Kaserne: 3118 m instead of 3328 m). Transform both arguments to EPSG:25833 (UTM 33N) first.
5. **`npm run sim -- --speed 3` breaks ETA.** Movement runs 3× faster but `recordedAt` stays in wall-clock time, so vehicles arrive in a third of the predicted time. Demo and evaluate ETA at `--speed 1`, and change the README quick start, which currently uses 3.
6. **34–52 % of stop + direction pairs have no vehicle approaching in that direction** (8 vehicles, three simulated runs). Counting vehicles that will turn around at the terminus is therefore part of phase 1.

## 2. Method, and why

Three methods were compared against the repo's own `SimVehicle`: 8 vehicles, 3 s reports, 8 m GPS noise, 4 h to calibrate, then evaluation on later readings. Range over three seeds, for arrivals within 30 min:

| Method                                                      | Mean error | 90th percentile |
| ----------------------------------------------------------- | ---------- | --------------- |
| Remaining distance / current speed                          | 225–230 s  | 782–787 s       |
| Remaining distance / one calibrated average speed per route | 17–21 s    | 36–44 s         |
| Median time per segment + stop time, from history           | 13–19 s    | 32–43 s         |

- **Current speed is unusable:** a vehicle waiting at a stop reports 0 km/h.
- **Average speed gets nearly all of the benefit.** It is phase 1. Calibrated values were 23–26 km/h _including_ stops, so start with 25 km/h.
- **Segment history gains only 2–4 s here,** because the simulator has no traffic. Real streets vary by time of day, so the gain there may be larger, but this project has not measured that. Phase 2 is optional.
- Vehicles predicted through a turnaround: mean error 36–48 s using the median layover (60–75 s). Mark these as approximate.

## 3. Phase 1

### 3.1 Database

Migration `0002`: add nullable `route_id text references routes(id)` and `direction smallint` to `gps_logs`, and an index on `(route_id, direction, recorded_at)`. Update `schema.ts`, generate the SQL with `npm run db:generate -w apps/api`, and write both fields in `TelemetryService.ingest`. Update `docs/data-model.md`.

### 3.2 Pure logic: `apps/api/src/eta/eta.logic.ts`

No I/O, same style as `telemetry.logic.ts`.

```ts
export const ETA_CONFIG = {
  commercialKmh: { bus: 25, tram: 25 }, // average including stops, not cruising speed
  layoverS: 68, // wait at the terminus before turning round
  atStopRadiusM: 30,
  atStopMaxKmh: 3,
  maxOffRouteM: 150,
  maxAgeS: 60,
  maxEtaS: 45 * 60,
} as const;
```

Rules, with `x` = vehicle distance and `a` = stop distance, both in metres in the **same direction of travel**:

1. Skip a vehicle that has no route or direction, whose reading is older than `maxAgeS`, or that is more than `maxOffRouteM` from the line.
2. **Stop area:** `atStopRadiusM` either side of the stop. Inside it the ETA is 0:
   - stopped (speed below `atStopMaxKmh`), or not yet past the stop (`a >= x`) → `status: 'at_stop'`
   - moving past the stop (`a < x`, speed not known to be below `atStopMaxKmh`) → `status: 'leaving'`, shown as `Leaving` in aqua

   Decided after `eval:eta` on 2026-12-31: with only "stopped" counting as at the stop, GPS noise put 0.3 % of vehicles that had just left a few metres before the stop, and they were listed as arriving in ~0 s although the next visit was 20+ min later.

3. **Approaching:** `a - x > atStopRadiusM` → `(a - x) / commercial speed`, `status: 'approaching'`.
4. **Passed:** `x - a > atStopRadiusM`, so the vehicle has left the stop area and is not an arrival in this direction.
5. **After turnaround:** a vehicle on the same route in the _opposite_ direction → time to its terminus + `layoverS` + time from the new origin to the stop, `status: 'after_turnaround'`. If it is already standing at the terminus, use half of `layoverS`.
6. For rules 3 and 5, subtract the age of the reading (`now - recordedAt`) and clamp at 0.
7. Drop results above `maxEtaS`, sort ascending, apply the limit.
8. If a route visits the stop twice in one direction, use the next visit only.
9. A vehicle appears at most once per direction of the stop.

**The terminus is a special case.** At the last stop of a direction, passengers cannot board that trip. Do not list it as a departure there. The origin of the opposite direction is served by rule 5, where the stop distance is 0, so the ETA is time to terminus + layover.

### 3.3 Service, controller, module: `apps/api/src/eta/`

- `EtaModule` imports `TelemetryModule`, which must export `LiveStore`. Register `EtaModule` in `AppModule`.
- Stop distances change only on a GTFS import. Cache them in memory with a 60 s TTL. Query, verified against PostGIS:

```sql
SELECT rs.route_id, rs.direction, rs.sequence, rs.stop_id, r.total_distance_m,
       (CASE rs.direction WHEN 0 THEN f ELSE 1 - f END) * r.total_distance_m AS along_m
FROM route_stops rs
JOIN routes r ON r.id = rs.route_id AND r.is_active AND r.geometry IS NOT NULL
JOIN stops s ON s.id = rs.stop_id
CROSS JOIN LATERAL (
  SELECT ST_LineLocatePoint(ST_Transform(r.geometry, 25833),
                            ST_Transform(s.location, 25833)) AS f
) x;
```

- Locate the vehicles with **one** query for all relevant vehicles (`unnest` or `VALUES`), not one per vehicle. Return `f` and the distance to the line in metres (`ST_Distance` on the transformed geometries).
- Pass values as bound parameters through Drizzle's `sql` tag. Never concatenate strings.

**`GET /api/stops/:id/arrivals?limit=5`**: limit 1–20, default 5. Unknown stop → 404, invalid limit → 400, no vehicles → 200 with an empty list.

```json
{
  "stop": { "id": "S04", "name": "Nauener Tor" },
  "generatedAt": "2026-12-31T15:00:00.000Z",
  "arrivals": [
    {
      "vehicleId": "…",
      "label": "TRAM-201",
      "routeId": "sample-96",
      "direction": 0,
      "destination": "Campus Jungfernsee",
      "etaSeconds": 138,
      "status": "approaching",
      "crowding": "low"
    }
  ]
}
```

`direction` and `destination` describe the vehicle **when it serves this stop**, so for `after_turnaround` they are the opposite of its current direction. Its `crowding` must be `"unknown"`, because everyone leaves at the terminus.

### 3.4 Web

- `LiveMap`: make stops clickable. A vehicle under the pointer wins over a stop. Query a box of about ±10 px, since stop circles are only 2.5 px wide when zoomed out.
- Selecting a stop clears the selected vehicle, and the reverse. Highlight the selected stop.
- A stop list or search field in the panel, so ETA also works by keyboard and without the map.
- Arrivals section in the panel: `LineBadge`, destination, time, `Occupancy`. Clicking a row selects that vehicle.
- Refresh every 10 s. Cancel the old request when the stop changes. Count down locally from the moment the response **arrived**, not from `generatedAt`, so a wrong phone clock cannot shift the ETA.
- Text, as a tested function in `lib/format.ts`: `At stop` · `Leaving` (aqua) · under 45 s `Now` · otherwise rounded minutes, `3 min`. Prefix `after_turnaround` with `about`.
- Loading, error (keep the last result, say it may be outdated) and empty state (`No vehicles on the way right now`).

### 3.5 Tests

Unit tests for `eta.logic.ts`. Tram 96, outbound stop positions: Hauptbahnhof 0, Alter Markt 578, Nauener Tor 1536, Campus Jungfernsee 4279.

| Case                                                     | Expected                 |
| -------------------------------------------------------- | ------------------------ |
| Vehicle at 578 m moving, stop at 1536 m, fresh reading   | 138 s (958 m at 25 km/h) |
| Same, reading 10 s old                                   | 128 s                    |
| At 1530 m, 0 km/h, stop at 1536 m                        | `at_stop`, 0 s           |
| At 1510 m, 30 km/h, stop at 1536 m                       | `at_stop`, 0 s           |
| At 1550 m, 30 km/h, stop at 1536 m                       | `leaving`, 0 s           |
| At 1567 m, 30 km/h, stop at 1536 m                       | not an outbound arrival  |
| Reading 61 s old, or 200 m off the line                  | skipped                  |
| Outbound, standing at 4279 m, stop is the inbound origin | `after_turnaround`, 34 s |
| Two vehicles                                             | sorted by ETA            |

E2E in `test/eta.e2e-spec.ts`, on the imported sample feed: post a reading on tram 96, then find that vehicle **by its label** in the arrivals. Check the ETA within ±5 s and the response under 2 s. Cover 404 and 400. Clean up as `telemetry.e2e-spec.ts` does.

### 3.6 Evaluation script

`npm run eval:eta`: drive `SimVehicle` in memory with a fixed seed, call the real `eta.logic.ts` on each simulated report, and compare with the time the vehicle actually stopped. Print mean error, 90th percentile and bias for 0–2, 2–5, 5–10 and 10+ min, for `approaching` and `after_turnaround` separately. No database needed.

**Pass:** mean error at most 30 s for `approaching`, at most 60 s for `after_turnaround`. If it fails, find the cause. Do not raise the limit.

The estimator must never import constants from the simulator (cruise speed, stop time). That would leak the answer into the prediction.

## 4. Phase 2, optional: learn from history

Only after phase 1 is merged and deployed.

- Add traffic to the simulator first (slower segments at rush hour). Without it there is nothing to learn.
- Compute the median run time per route, direction and segment, and the median stop time, from `gps_logs`. Refresh on a schedule and fall back to phase 1 below 5 samples.
- Keep it only if `eval:eta` shows a clear improvement. Otherwise record the result as an ADR and leave it out.

## 5. Out of scope

Schedules and delays (week 5), crowding history (rest of week 4), machine learning, WebSocket push for ETA, authentication.

Known limits to state in the README: inbound trips reuse the outbound line; in the full VBB feed each platform can be a separate stop; lines that cross themselves can be located on the wrong branch.

## 6. Commits

1. `feat(db): store route and direction on gps_logs`
2. `feat(eta): add ETA calculation with unit tests`
3. `feat(eta): add arrivals endpoint with e2e tests`
4. `feat(eta): add evaluation script`
5. `feat(web): show arrivals for a selected stop`
6. `docs: document ETA method, accuracy and limits` (README, requirements FR2 + NFR1.2, an ADR with the table from section 2, quick start at `--speed 1`)

Before each commit: `npm run lint && npm run format:check && npm test && npm run build`. For 1 and 3, also `npm run test:e2e -w apps/api`.
