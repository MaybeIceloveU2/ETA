# simulator

Stands in for the on-board **GPS tracker and passenger counter** from the SRS (UC005). Each
simulated vehicle shuttles along a real route: it accelerates, cruises, brakes, waits at each stop
while passengers get on and off, and turns around at the terminus. Every few seconds it sends the
same message a real device would to `POST /api/telemetry`.

```bash
npm run sim                                   # from repo root; API must be running
npm run sim -- --speed 5 --hour 8 --seed 42   # 5× faster, morning rush, repeatable run
```

| Option       | Env var          | Default                 |                                              |
| ------------ | ---------------- | ----------------------- | -------------------------------------------- |
| `--api`      | `API_URL`        | `http://localhost:3000` | API base URL                                 |
| `--key`      | `DEVICE_API_KEY` | from `.env`             | must match the API                           |
| `--interval` | `SIM_INTERVAL`   | `3`                     | seconds between reports (NFR1.1 target: ≤ 5) |
| `--speed`    | `SIM_SPEED`      | `1`                     | time multiplier for demos                    |
| `--hour`     | `SIM_HOUR`       | Berlin time now         | fixes the hour used for passenger demand     |
| `--seed`     | `SIM_SEED`       | random                  | same seed → same run                         |

| File                 | Responsibility                                                    |
| -------------------- | ----------------------------------------------------------------- |
| `geo.ts`             | Distances, position along a route line, projecting stops onto it  |
| `vehicle.ts`         | Driving model: acceleration, braking, dwell times, turning around |
| `passengers.ts`      | Time-of-day demand and boarding/alighting at a stop               |
| `assign.ts`          | Puts vehicles on routes of their mode, evenly spaced              |
| `api.ts` / `main.ts` | Talks to the API, runs the clock                                  |

Vehicles whose label starts with `TRAM` run on tram routes, all others on bus routes.
