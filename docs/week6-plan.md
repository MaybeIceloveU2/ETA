# Week 6: passenger feedback and admin review (FR1, FR8)

**Goal:** a passenger tells the operator what went wrong or what could be better, without an
account. An admin sees the feedback and moves it from open to resolved.

**Done when:** `POST /api/feedback` stores checked, rate-limited feedback with an optional line and
stop; `/api/admin/feedback` lists and updates it behind the week 5 guards; the passenger map has a
"Send feedback" form and the admin a Feedback tab; e2e tests prove the rules.

**Status: done** (branch `feat/feedback`: the 6 planned commits plus one security fix after
review). What was built and its known limits are in the README, section "Passenger feedback", and
in ADR-013.

Baseline on 2026-12-31, `main` at `acc92fb`: 183 unit tests (api 129, simulator 13, web 41) and
46 e2e tests pass.

## 1. Facts about the current code that shape the design

1. **The table exists.** `feedback` has `id`, `user_id` (nullable, `on delete set null`),
   `category` (`bug` | `suggestion` | `service` | `other`), `comment`, `status` (`open` |
   `in_review` | `resolved`, default `open`), `created_at`, `updated_at`. No API uses it yet.
2. **`updated_at` is not updated by the database.** It only has a default, so the API must set it
   on every change.
3. **There is no line or stop on feedback.** Adding them needs migration `0003` (generated with
   `npm run db:generate -w apps/api`).
4. **Passengers have no accounts** (week 5, out of scope). Feedback is anonymous: `user_id` stays
   null.
5. **The passenger app already knows what is selected.** `App.tsx` holds `selectedId` (vehicle,
   which has a `routeId`) and `selectedStopId`, so the form can be filled in from them.
6. **The API does not set Express `trust proxy`.** `req.ip` is the direct client address. Behind a
   reverse proxy every passenger would share the proxy's address, so a per-address limit would act
   as one global limit. Fine for local use; must be set when deploying (week 8).
7. **The web app never renders HTML from data** (no `dangerouslySetInnerHTML`). React escapes text,
   so a comment cannot inject a script into the admin screen.
8. **The week 5 pieces are reusable:** `SessionGuard` + `AdminGuard` + `JsonBodyGuard`,
   `checkFields`-style validators, `addressBucket` for IPv6 /64, `pgError` for constraint errors,
   and the admin screen layout.

## 2. Decisions, and why

| Decision                | Chosen                                                                                                                                 | Rejected, and why                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Who can send            | Anyone, anonymous (user decision, 2026-12-31)                                                                                          | Passenger accounts: none exist; an email field brings GDPR duties (consent, deletion, storage limits) |
| Line and stop           | Optional `route_id` and `stop_id` columns, foreign keys with `on delete set null` (user decision, 2026-12-31)                          | Free text only: "96 was late at Hbf" cannot be filtered or counted                                    |
| Spam                    | Redis counter per address bucket: 5 per 10 min; plus a global cap of 300 per hour, so a botnet cannot fill the table                   | No limit: an open form is filled by bots within days. CAPTCHA: a third-party service and worse UX     |
| What is stored          | Category, comment, line, stop, status, times. **No IP address in the database**; the Redis counter keeps it only until the window ends | Storing the IP for abuse checks: personal data under GDPR for little gain here                        |
| Comment size            | 3–1000 characters after trimming                                                                                                       | No upper bound: one request could store megabytes                                                     |
| Unknown line or stop id | 400 "Unknown line" / "Unknown stop", mapped from the foreign-key error (23503)                                                         | Checking first with a SELECT: two queries and a race                                                  |
| Status changes          | Admin may set any of the three statuses (also reopen); `updated_at` set to `now()`                                                     | A strict open → in_review → resolved machine: real triage sometimes reopens                           |
| Admin list              | Newest first, filter by status and line, 100 per page with a `before` cursor (created_at)                                              | Offset paging: skips or repeats rows while new feedback arrives                                       |
| Passenger reply         | None. The form says the operator reads every message but cannot answer                                                                 | Reply by email: needs an email address (see first row)                                                |

## 3. API

| Method & path                                                   | Who    | What                                                                                 |
| --------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------ |
| `POST /api/feedback` `{ category, comment, routeId?, stopId? }` | anyone | 201 `{ id }`; 400 bad fields or unknown line/stop; 415 not JSON; 429 too many        |
| `GET /api/admin/feedback?status=&routeId=&before=`              | admin  | up to 100 items, newest first, each with line short name and stop name; `nextBefore` |
| `PATCH /api/admin/feedback/:id` `{ status }`                    | admin  | the updated item; 400 bad status; 404 unknown id                                     |

## 4. Tests

- **Unit:** feedback validator (categories, trimming, lengths, optional ids, unknown fields), cursor
  parsing, form text helpers in the web app.
- **e2e:**
  - send with and without line and stop; trimmed comment stored; status starts `open`
  - 400 for each bad field, unknown line, unknown stop; 415 for a form post
  - 429 on the 6th message from one address; the global cap (lowered through config in the test)
  - admin list: 401 / 403, newest first, status and line filters, cursor gives the next page
    without repeats
  - status change sets `updated_at`; 400 bad status; 404 unknown id; non-UUID id 400

## 5. Out of scope

Passenger accounts and replies, attachments or photos, editing or deleting feedback, admin notes,
email alerts for new feedback, automatic deletion after a retention period (noted as a known
limit), `trust proxy` (week 8, with the deployment).

## 6. Commits

1. `docs: add week 6 plan for passenger feedback`
2. `feat(feedback): passengers send feedback` (migration 0003, validator, rate limits, unit + e2e)
3. `feat(admin): review feedback` (list with filters and cursor, status change, e2e)
4. `feat(web): send feedback from the map` (form in the panel, filled from the selection)
5. `feat(web): admin feedback tab`
6. `docs: document feedback` (README, requirements FR1 / FR8, ADR-013 anonymous feedback and limits)

Before each commit: `npm run lint && npm run format:check && npm test && npm run build`. For 2–3,
also `npm run test:e2e -w apps/api`.
