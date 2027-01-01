# Week 8: deploy, demo GIF, write-up

**Goal:** the app runs on the internet with HTTPS, with simulated buses moving on the live map; the
README opens with the link and a short GIF; a write-up explains what was built and why.

**Done when:** `https://<domain>/` shows the live map with moving vehicles and `/admin/` accepts a
login on one small rented server; one command (`docker compose -f docker-compose.prod.yml up -d
--build`) starts everything; Postgres, Redis and the API port are not reachable from the internet;
the feedback and login limits count each visitor's own address behind the proxy; the README has the
live link, `docs/images/demo.gif` and a "Deploy" section; `docs/write-up.md` exists; the roadmap's
week 8 is checked.

Baseline on 2027-01-01, `main` at `687b5b7`: 238 unit tests (api 177, simulator 13, web 48) and
65 e2e tests pass (CI green on PR #5).

## 1. Facts about the current code that shape the design

1. **Nothing serves the web app in Docker.** `docker-compose.yml` has db, redis, api and the
   simulator; the web app only runs through Vite in dev, where Vite forwards `/api`, `/health` and
   `/socket.io` to the API on the same origin.
2. **The web app expects one origin.** `VITE_API_URL` is empty by default, CORS is closed unless
   `CORS_ORIGINS` is set, and the admin session cookie is `SameSite=Strict`. Serving the pages and
   the API from one address keeps all three as they are.
3. **The session cookie gets `Secure` when `NODE_ENV=production`**, which the API image sets. The
   browser then only sends it over HTTPS, so the server needs HTTPS for the admin to work.
4. **Limits use `req.ip`** (feedback: per address and per /48; login: failures per address). Express
   does not set `trust proxy`, so behind a proxy every visitor would have the proxy's address and
   share one limit: 5 feedback messages per 10 minutes for the whole world (noted in week 6 and
   ADR-013).
5. **The dev compose file publishes Postgres (5432) and Redis (6379) to the host**, with the default
   password `transit` and no Redis password. On a public server that is an open database. Docker's
   published ports also skip the `ufw` firewall.
6. **The API image has no way to load data.** `gtfs:import` and `db:seed` run with `tsx` (a dev
   dependency) and read `data/gtfs-sample`; the runtime image has neither. The build stage has
   both the dev dependencies and the scripts, but not `data/`.
7. **The simulator only starts with `--profile demo`** and needs the same `DEVICE_API_KEY` as the
   API.
8. **`docker-compose.override.yml` is local only** (excluded in `.git/info/exclude`, changes the DB
   port). Docker loads it automatically with the default file name, not with `-f`.

## 2. Decisions, and why

| Decision           | Chosen                                                                                                                                                                             | Rejected, and why                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where              | One small rented Linux server with Docker (user decision, 2027-01-01); at least 2 vCPU / 4 GB so images can build on it                                                            | Free hosting sites: databases expire or sleep, PostGIS support varies, the map is empty after a sleep                                             |
| Front door         | Caddy in its own container: HTTPS certificates by itself, serves the built web app, forwards `/api`, `/health`, `/socket.io`                                                       | nginx + certbot: two tools and a renewal job for what Caddy does in a few lines; the API serving the pages: mixes roles                           |
| Domain             | `<server-ip>.sslip.io` (a free name that points to the IP) unless the user has a domain; `DOMAIN` in the server `.env`                                                             | A bought domain: costs money and DNS setup, can be swapped in later with one variable                                                             |
| Client address     | `TRUST_PROXY` env var (hop count), read in `setupApp`; `1` in production, unset (off) elsewhere                                                                                    | Always on: without a proxy, anyone could fake their address in `X-Forwarded-For` and skip the limits                                              |
| Why `1` is safe    | Caddy ignores an incoming `X-Forwarded-For` and writes the real client address; the API port is not published, so every request passes through Caddy                               | Trusting a whole IP range: more to explain, same result with one proxy                                                                            |
| Production file    | A separate `docker-compose.prod.yml`: no published ports except Caddy's 80/443, passwords from the server `.env` (no defaults), the simulator always on, `restart: unless-stopped` | One compose file with overrides: the dev defaults (open ports, `transit` password) would leak into production                                     |
| Loading data       | A `tools` stage in the API Dockerfile (build stage + `data/gtfs-sample`), run once with `docker compose run --rm tools npm run gtfs:import` / `db:seed`                            | Running the scripts from a laptop through an SSH tunnel: more steps to explain; baking data into the API image: larger image, runs on every start |
| Data on the server | The bundled Potsdam sample feed and the 8 demo vehicles                                                                                                                            | The full VBB feed: large download, not needed to show the app                                                                                     |
| Secrets            | The server's `.env` only, never in git. Database password and device key made on the server with `openssl rand`; the user types the admin password                                 | Secrets in the compose file or CI: they would end up in the public repo                                                                           |
| How it updates     | `git pull && docker compose -f docker-compose.prod.yml up -d --build` on the server, written in the README                                                                         | Deploy from CI: needs SSH keys in GitHub secrets and more moving parts for a demo                                                                 |
| Demo GIF           | Record the live map for about 10 s with the browser pane, cut and shrink with `ffmpeg` (installed), under 5 MB in `docs/images/`                                                   | A video file: GitHub READMEs show GIFs inline, not videos from the repo                                                                           |

## 3. Steps

1. **Trust proxy.** `setupApp` reads `TRUST_PROXY` (a whole number of hops) and sets it on Express;
   an invalid value stops the start with a clear error. An e2e test shows that with `TRUST_PROXY=1`
   two different `X-Forwarded-For` addresses get separate feedback limits, and that without it the
   header is ignored.
2. **Production setup.**
   - `apps/web/Dockerfile`: build the web app with Node, then copy `dist` into a Caddy image.
   - `Caddyfile`: `{$DOMAIN}`, forward `/api/*`, `/health`, `/socket.io/*` to `api:3000`, serve the
     rest as files (`/admin/` included), gzip.
   - `apps/api/Dockerfile`: a `tools` stage.
   - `docker-compose.prod.yml`: db and redis without ports, api with `TRUST_PROXY=1` and
     `RUN_MIGRATIONS=true`, simulator, caddy on 80/443 with volumes for its certificates, tools
     behind a profile so it never starts by itself.
   - `.env.example`: the production variables (`DOMAIN`, `TRUST_PROXY`).
   - Checked on the Mac first with `DOMAIN=localhost` (Caddy's own local certificate).
3. **Deploy.** The user rents the server with their SSH key and sends the IP. Then: install Docker,
   firewall (22, 80, 443), clone the repo, write `.env`, start, load data, check from outside.
4. **Demo GIF and README.** Live link at the top, the GIF, a "Deploy" section with the commands.
5. **Write-up.** `docs/write-up.md`: the problem, what it does, how it is built, the main
   decisions, the test and load numbers, the limits and what comes next. Roadmap week 8 checked.

## 4. Tests and checks

- **Unit / e2e:** the trust proxy test above; all existing tests still pass.
- **Local production run:** the stack starts from nothing with the prod file; the map loads over
  HTTPS and vehicles move; `/admin/` login works (temporary admin, deleted after); ports 5432, 6379
  and 3000 are not open on the host.
- **On the server:** the same checks from the Mac against the public address, plus a port check with `nc`
  that only 22, 80 and 443 answer; two feedback messages from two places count separately.

## 5. Out of scope

Backups of the database (demo data can be loaded again), monitoring and alerts, deploy from CI,
more than one API process, the full VBB feed, a bought domain (can be added with `DOMAIN` later).

## 6. Commits

1. `docs: add week 8 plan for the deployment`
2. `feat(api): trust the reverse proxy for client addresses` (`TRUST_PROXY`, e2e test)
3. `feat: production setup with Caddy` (web image, Caddyfile, prod compose, tools stage, env
   example)
4. `docs: deploy guide, live link and demo GIF` (after the server runs)
5. `docs: week 8 write-up` (write-up, roadmap, plan marked done)

Before each commit: `npm run lint && npm run format:check && npm test && npm run build`; e2e for
commit 2.
