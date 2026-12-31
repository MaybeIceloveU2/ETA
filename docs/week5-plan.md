# Week 5: admin login and fleet / route management (NFR2.1, FR6, FR7)

**Goal:** an admin logs in and adds, edits or retires vehicles and routes. Passengers keep using
the map without an account.

**Done when:** every admin endpoint answers 401 without a session and 403 for a non-admin, the
admin can manage vehicles and routes from `/admin/`, and e2e tests prove both.

**Status: done.** Built in the order of section 7, plus three security fixes found in review:
login attempts counted atomically and per IPv6 /64, and logout that only reports success once the
server has ended the session (and keeps the cookie on failure, so a retry can end it).

Baseline on 2026-12-31, branch `feat/crowding-history`: 103 unit tests (api 64, simulator 13,
web 26) and 22 e2e tests pass.

## 1. Facts about the current code that shape the design

1. **Passwords are already hashed.** `users` has `email`, `password_hash` and `role`
   (`admin` | `passenger`). `npm run db:seed` creates the first admin from `ADMIN_EMAIL` /
   `ADMIN_PASSWORD` with bcryptjs, cost 12. bcryptjs is already a dependency.
2. **There is no login, session or cookie handling.** Only telemetry is protected, by the shared
   `x-device-key` (`DeviceKeyGuard`). Express does not parse cookies by itself.
3. **CORS is open** (`app.enableCors()`), without credentials. In dev the web app reaches the
   API through the Vite proxy, so the browser sees one origin.
4. **TelemetryService caches the fleet for 30 s.** A vehicle that an admin deactivates or edits
   would keep reporting for up to 30 s unless the cache is reloaded.
5. **Vehicles cannot simply be deleted.** `gps_logs.vehicle_id` and `trips.vehicle_id` reference
   `vehicles` without cascade, and that history feeds ETA and crowding.
6. **The public fleet list is already safe.** `GET /api/vehicles` returns id, label, capacity and
   isActive, not plate numbers or tracker ids.
7. **There is no timetable to edit.** The GTFS importer keeps one representative trip per route
   and direction, to get the stop order. It stores no departure times. `trips` is for vehicle
   assignments. So "schedules" in FR7 has nothing to edit yet (see 5. Open question).
8. **The web app has no router.** It is one page with the map.

## 2. Decisions, and why

| Decision                   | Chosen                                                                                                                                                         | Rejected, and why                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| How a login is remembered  | Random 32-byte token in an `HttpOnly`, `SameSite=Strict` cookie; Redis stores `session:<sha256(token)>` → user id and role, 8 h                                | JWT: cannot be revoked before it expires, and is often kept in `localStorage`, where any injected script can read it |
| Cross-site request forgery | `SameSite=Strict`, plus changes only accept `Content-Type: application/json` (a cross-site form cannot send that without a CORS preflight, which stays closed) | CSRF tokens: more moving parts for the same protection here                                                          |
| Password check             | bcryptjs compare; an unknown email is compared against a dummy hash, so both answers take the same time                                                        | Answering faster for unknown emails tells an attacker which accounts exist                                           |
| Guessing passwords         | Redis counter per email + IP: 5 failures in 15 min → 429                                                                                                       | No limit: an 8-character password can be guessed online                                                              |
| Who may do what            | `SessionGuard` (logged in) + `AdminGuard` (role `admin`) on every `/api/admin/*` route                                                                         | Per-handler checks: easy to forget one                                                                               |
| Deleting a vehicle         | Hard delete only if it never reported; otherwise 409 "deactivate instead". Deactivate = `isActive: false`                                                      | Cascade delete: would erase the history ETA and crowding learn from                                                  |
| Fleet cache                | Admin changes call `TelemetryService.reloadLookups()`, so they apply at once                                                                                   | Waiting up to 30 s for the cache                                                                                     |
| Input checks               | Hand-written pure validators in `admin.logic.ts`, unit-tested, like `telemetry.logic.ts`                                                                       | class-validator: a new dependency and decorators for about 10 fields                                                 |
| Admin UI                   | A second Vite page, `admin/index.html`, served at `/admin/`                                                                                                    | A router: a new dependency; the passenger bundle would grow and the admin would load MapLibre for nothing            |
| GTFS re-import             | Stays a command (`npm run gtfs:import`)                                                                                                                        | Upload in the browser: VBB feeds are hundreds of MB                                                                  |

## 3. API

| Method & path                                | Who       | What                                                                               |
| -------------------------------------------- | --------- | ---------------------------------------------------------------------------------- |
| `POST /api/auth/login` `{ email, password }` | anyone    | 204 + session cookie; 401 "Wrong email or password"; 429 after 5 failures          |
| `POST /api/auth/logout`                      | logged in | 204, session deleted in Redis, cookie cleared                                      |
| `GET /api/auth/me`                           | logged in | `{ email, role }`, else 401                                                        |
| `GET /api/admin/vehicles`                    | admin     | full fleet incl. plate, tracker id, current load                                   |
| `POST /api/admin/vehicles`                   | admin     | 201; 400 for bad fields; 409 naming the duplicate field (label, plate, tracker id) |
| `PATCH /api/admin/vehicles/:id`              | admin     | label, plate, capacity (1–400), tracker id, isActive                               |
| `DELETE /api/admin/vehicles/:id`             | admin     | 204 if it never reported, else 409                                                 |
| `GET /api/admin/routes`                      | admin     | all routes incl. inactive                                                          |
| `PATCH /api/admin/routes/:id`                | admin     | isActive, colour (`#RRGGBB`), short and long name                                  |

Cookie: `sid`, `HttpOnly`, `SameSite=Strict`, `Path=/api`, `Secure` when `NODE_ENV=production`.

## 4. Tests

- **Unit:** validators (every field, edge values), cookie parsing, login rate-limit window.
- **e2e:**
  - login right, wrong password, unknown email (same message), 429 on the 6th failure
  - `me` with and without a session; logout makes the old cookie useless
  - every admin route: 401 without a cookie, 403 for a passenger account the test creates
  - vehicle create / edit / duplicate 409 / delete 409 with history / deactivate, then telemetry
    for it answers 403 at once
  - route deactivate hides it from `GET /api/routes`; bad colour 400

## 5. Schedules (FR7): deferred

Nothing stores departure times today (fact 7). Options considered:

- **a. Defer** timetables to a later week and do routes only now. Smallest change. **Chosen**
  (user decision, 2026-12-31): login and fleet management already fill the week.
- b. Simple service pattern per route: first and last departure plus "every N minutes".
- c. Import real GTFS timetables (stop_times + calendar). Large: VBB's stop_times is hundreds of
  MB, and it opens schedule-based ETA and delays.

FR7 stays "routes ✅ · schedules later" in `docs/requirements.md`.

## 6. Out of scope

Timetables (section 5), creating admin accounts in the UI (the seed makes the first one),
passenger accounts and sign-up,
password reset, audit log of admin changes, per-device telemetry credentials.

## 7. Commits

1. `feat(auth): log in and out with sessions in Redis` (+ unit + e2e)
2. `feat(admin): manage vehicles` (guards, API, cache reload, e2e)
3. `feat(admin): manage routes` (API, e2e)
4. `feat(web): admin login page at /admin/`
5. `feat(web): admin fleet and route screens`
6. `docs: document auth and admin` (README, requirements FR6 / FR7 / NFR2.1, ADR-011 sessions)

Before each commit: `npm run lint && npm run format:check && npm test && npm run build`. For
1–3, also `npm run test:e2e -w apps/api`.
