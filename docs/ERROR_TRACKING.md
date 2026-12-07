# Error tracking (GlitchTip)

Errors from the API and the web app go to **GlitchTip, self-hosted on our own server** (owner,
2026-12-01). GlitchTip speaks the Sentry SDK protocol, so the apps use the official
`@sentry/node` (the API and the web server) and `@sentry/browser` SDKs; the error data never
leaves our server.

**Off by default.** Without a DSN nothing is initialised and nothing is sent — CI, every test run
and any machine that doesn't set one. The browser doesn't even download the SDK.

## It never affects the app (owner, 2026-12-01)

**Opt in, never opt out.** Every SDK default integration is off (`defaultIntegrations: false`): by
default the SDKs patch `http`, `fetch`, the console, timers and `Function.prototype.toString`, add
process handlers that change how a crash exits (`@sentry/node` keeps an unhandled rejection from
ending the process), add `sentry-trace` / `baggage` to outgoing requests (the API's Web Push calls to
Google, Mozilla and Apple included), and `@sentry/nextjs`'s server init adds a `Server-Timing` header
to every response. So the web app uses `@sentry/node` on its server and `@sentry/browser` in the
browser, not `@sentry/nextjs` (source maps were already uploaded with sentry-cli). Only these are
added back (`NODE_INTEGRATIONS`, `BROWSER_INTEGRATIONS` in the shared module), none of which patches
anything:

- Node (API, web server): linked causes, duplicate suppression, the runtime context, the source
  lines around a frame (masked). No OpenTelemetry setup, no loader hooks. Process crashes are
  reported through Node's `uncaughtExceptionMonitor`, which only looks: the process prints and exits
  exactly as without it (whether the event leaves first is best effort).
- Browser: `window.onerror` / `onunhandledrejection` (chained), linked causes, duplicate suppression,
  the page URL and user agent. No tracing, breadcrumbs, sessions, or wrapped timers and listeners.

Error tracking only looks on: with it off or on, with GlitchTip up, slow or down, every API answer
(status, body, headers) and every screen is exactly what it is without it.

- **Off (no DSN): nothing is loaded.** The API `require`s `@sentry/node` only once a DSN is set;
  the browser `import()`s its SDK behind `NEXT_PUBLIC_SENTRY_DSN`, which a build without a DSN
  inlines as `''`, so that code is removed from the bundle. Measured 2026-12-01 against `origin/dev`
  (Turbopack builds with the same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, which makes two builds
  byte-comparable): every one of the 43 routes' first-load JS is **+0 bytes** (raw and gzip). API
  start-up to a healthy `/health`, same folder, 9 alternating runs: 744 ms on dev, 745 ms with this.
  No CSP origin is added without a DSN.
- **The debug page exists only in a build made with `ERROR_TEST_ROUTES=1`** (`page.debug.tsx`, like
  the smoke-only `page.e2e.tsx`), so no other build carries its route or its words
  (`locales/<lang>/debug-errors.json`).
- **Nothing in the app's own code paths changed behaviour.** The error boundaries, the layouts and
  `useErrorReference` are untouched: the browser SDK picks up a boundary's crash from the
  `[error-ref <code>]` line every boundary already logs. A Prisma validation error still answers
  400 `PRISMA_VALIDATION`, as before; it is reported anyway (it is our bug).
- **On, reporting is after the fact and can't throw.** The API filter reports once the answer has
  been sent, on a later turn of the event loop; the user's role lookup runs there too, gives up after
  500 ms, runs at most one at a time, and is skipped for any Prisma error (the database may be the
  problem — down, or its pool exhausted). Every capture is wrapped: a failure is
  logged once and swallowed. The SDKs send in the background (never awaited on a request) and wait
  at most 500 ms for unsent events on shutdown (`shutdownTimeout`). A broken SDK or DSN leaves
  tracking off; the app starts as it would without it.
- **Guards:** `test/error-tracking-no-effect.e2e-spec.ts` (with the real SDK on, GlitchTip down: the
  same response headers on a route that answers, one that fails and `/health`; no `sentry-trace` or
  `baggage` on an outgoing `fetch` or `http` request; a start with an unreachable database exits with
  the same non-zero code, as fast) and the smoke spec `36-error-tracking-no-effect` (no
  `Server-Timing`, `sentry-trace` or `baggage` on any page response or any request the browser
  makes). In the "GlitchTip down" legs these are the guard; the API log there shows
  `Error tracking on (environment dev)`, so the leg really ran with tracking on (turbo passes
  `SENTRY_DSN` and `SENTRY_ENVIRONMENT` to `test:e2e`).
- **Proved on every PR:** CI runs API e2e and both smoke jobs a second time with
  `SENTRY_DSN=http://key@127.0.0.1:9/1` (a port that refuses every connection) and
  `SENTRY_ENVIRONMENT=dev` — the jobs named "(GlitchTip down)" — with the same specs and time
  budget. `test/error-tracking-down.e2e-spec.ts` points the API at a server that accepts and never
  answers: a 500 still answers at once, with the same body as with tracking off.

## What is captured

| Where | What | Not captured |
|---|---|---|
| API | unhandled errors and every **5xx** answer, through the one `AllExceptionsFilter`, plus a query Prisma refused to build (still answered 400); failed scheduled jobs (`JobRunner`); outbox deliveries marked **dead** | any other **4xx** — a `CodedException` with a 4xx status is an expected refusal |
| Web, browser | crashes caught by the error boundaries (`error.tsx`, `global-error.tsx` — from the `[error-ref <code>]` line `useErrorReference` logs), uncaught errors, unhandled promise rejections | a boundary error that came from the server (it has a `digest`): the server already sent it |
| Web, server | errors in server components, server actions, route handlers and the proxy (`onRequestError`) | — |
| Website, browser (`apps/website`) | the same as the web app's browser: crashes its error boundaries catch (the `[error-ref <code>]` line), uncaught errors, unhandled rejections | a boundary error with a `digest`; there is never a user (the site has no sign-in) |
| Website, server | errors in server components, route handlers and the proxy (`onRequestError`), tagged with the route template and digest | — |

Every event carries:

- `environment`: `local`, `dev`, `testing` or `prod` (`SENTRY_ENVIRONMENT`);
- `release`: the git SHA (or version) the build was made from (`SENTRY_RELEASE`);
- API: `error_code` (the envelope's code), `status_code`, `method` and `route` — the **route
  template** (`/hr/employees/:id`), never the raw URL with its ids; jobs: `job`; dead deliveries:
  `event_name`, `listener`, `delivery_id`;
- web: `route` (`/[locale]/employees/[id]`), `route_type` and the `reference` code the error screen
  shows (server: Next's digest; browser: the `C-…` code), so a code a person quotes finds the event;
- the signed-in user as `{ id }`, and their role keys in the `user_roles` tag (GlitchTip keeps only
  the id of a user object) — never a name, email or IP. API: from the request. Browser: for each
  event the browser asks the web server who is signed in (`GET /api/error-tracking/user`, the session
  cookie travels with it; `{ id, roles }` or `null`), so no component, prop or layout changes and
  after sign-out events carry no user. That route answers 404 in a build without a DSN, and the
  browser only asks while it is reporting an error.

**Tracing and session replay are off.** GlitchTip supports performance tracing (transactions and
spans); we keep it off, pinned: `tracesSampleRate: 0` (an unset rate would let a
`SENTRY_TRACES_SAMPLE_RATE` variable turn it on) and `tracePropagationTargets: []` (no
`sentry-trace` / `baggage` header on any outgoing request). Its docs don't list session replay, and
we never add the replay integration.

## What is scrubbed

Two layers, both from `packages/shared/src/error-tracking.ts` (importable alone as
`@school-erp/shared/error-tracking`). Both SDKs are initialised only through `errorTrackingOptions()`,
checked by `assertScrubbed()` right before `init`, and a guard test in each app fails on any other
`init(`.

**1. The SDKs collect nothing personal themselves** (`dataCollection`, SDK v11 — it replaced
`sendDefaultPii`, which v11 no longer reads): `userInfo: false` (no IP: the browser tells GlitchTip
`infer_ip: "never"`), `cookies: false`, `httpHeaders: { allow: ['user-agent'] }`, `httpBodies: []`,
`urlQueryParams: false`, `stackFrameVariables: false`, `databaseQueryData: false` (and GraphQL, AI,
MCP and queue data off). `serverName` is the environment, never the host name.

**2. One pure function, `scrubEvent`, is the `beforeSend` of both SDKs** (and `scrubBreadcrumb`
their `beforeBreadcrumb`). It removes the same again, whatever an integration added:

- drops request bodies, cookies, and every header but `user-agent` (so `authorization` goes);
- drops query-string values and keeps the keys (`?q=Mona&page=2` → `?q=&page=`), in `query_string`
  and in every URL; the API's request URL becomes the route template;
- keeps only the runtime contexts — `os`, `runtime`, `browser`, `device`, `culture`, `app`, `trace` —
  and the response's status code; everything else goes (e.g. `nextjs`, which holds the raw request
  path with its query);
- drops local variables (`vars` of every frame) and `extra`;
- drops breadcrumbs' data; keeps their category, and their message only when it holds no field
  values (plain words only: no digits, quotes, `=`, `:`, `@` or Arabic text) — never a console
  line's;
- sets the user to `{ id, roles }` only, and `server_name` to the environment;
- cuts any Prisma error's message (`PrismaClient…Error`) to its first line — the rest prints the
  query with its values, or the row Postgres refused — from every path: requests, jobs, the outbox,
  uncaught errors;
- masks, in error messages, log messages, tag values and URL paths: 14-digit numbers (national IDs)
  → `[national-id]`, IBAN-looking strings (any case) → `[iban]`, emails → `[email]`, phone numbers →
  `[phone]`, a constraint error's quoted row (`Failing row contains (…)` → `([row])`) and key value
  (`Key (name)=(…)` → `([value])`).

The API's filter also reports a Prisma validation error with only its first line and the stack
(`reportable()`); its answer stays 400 `PRISMA_VALIDATION`. When Prisma can't reach the database, a
report goes without the user's role keys (looking them up would wait on the same database);
otherwise that lookup gives up after 500 ms.

Checked against the real SDKs, not only the options: `error-tracking.sdk.spec.ts` (API,
`@sentry/node`), `error-tracking.sdk-server.test.ts` (web server, `@sentry/node`) and
`error-tracking.sdk-browser.test.ts` (browser) initialise each SDK as the app does with a transport
that keeps the envelopes, and check that no IP, query value, cookie, authorization header, Prisma
query or refused row is in them.

## Running GlitchTip locally

`deploy/glitchtip/docker-compose.yml` follows GlitchTip's official compose with pinned versions
(GlitchTip 7.0.0, Postgres 18.7, Valkey 9.2.1), its own database and cache, and the web port bound
to `127.0.0.1:8010` (never 3000/3001). It needs about 512 MB of RAM.

```bash
# Start (a fresh secret each time is fine locally; keep it if you keep the data)
export GLITCHTIP_SECRET_KEY=$(openssl rand -hex 32)
docker compose -f deploy/glitchtip/docker-compose.yml up -d
# The first start runs its migrations; wait until this answers 200:
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8010/

# An admin account (type a password when asked)
docker compose -f deploy/glitchtip/docker-compose.yml exec web ./manage.py createsuperuser
```

### Organisation, projects and DSNs

1. Open <http://localhost:8010>, sign in with the admin account.
2. Create an organisation (e.g. "School ERP local").
3. Create a team, then **two projects**: `school-erp-api` (platform Node) and `school-erp-web`
   (platform Next.js). One project per app keeps their issues and source maps apart.
4. In each project: **Settings → Client Keys (DSN)** — copy the DSN
   (`http://<key>@localhost:8010/<project id>`).
5. For source maps: **Profile → Auth Tokens** → a token with `project:releases`, `project:write` and
   `org:read`. Keep it in your local secrets, never in git.

### Pointing the apps at it

`apps/api/.env` (`src/instrument.ts` reads only the `SENTRY_*` and `ERROR_TEST_ROUTES` keys from it,
before anything else — the real environment wins; an unknown `SENTRY_ENVIRONMENT` counts as
`local` and never stops a boot):

```bash
SENTRY_DSN=http://<api key>@localhost:8010/1
SENTRY_ENVIRONMENT=local
# SENTRY_RELEASE=<git sha>   # a .env file isn't a shell: write the value, or leave it unset locally
ERROR_TEST_ROUTES=1          # only to use the debug routes below
```

Or for one run: `SENTRY_RELEASE=$(git rev-parse --short HEAD) pnpm --filter api start`.

`apps/web/.env.local` — the `NEXT_PUBLIC_*` values are **baked into the build**; the server reads
`SENTRY_*` at run time first and falls back to them:

```bash
NEXT_PUBLIC_SENTRY_DSN=http://<web key>@localhost:8010/2
NEXT_PUBLIC_SENTRY_ENVIRONMENT=local
NEXT_PUBLIC_SENTRY_RELEASE=<same as the API>
ERROR_TEST_ROUTES=1
SENTRY_ENVIRONMENT=local                       # the debug page needs the environment named
```

The browser posts its events straight to GlitchTip, so the pages' CSP `connect-src` adds the DSN's
origin when `NEXT_PUBLIC_SENTRY_DSN` is set (`src/lib/security/security-headers.ts`). On a server GlitchTip
must be reachable from the users' browsers on that origin.

## The public website (`apps/website`)

Started the same way as the web app (T15; docs/ARCHITECTURE.md → Public website): `@sentry/node` on
its server (`src/instrumentation.ts`), `@sentry/browser` in the browser (`src/instrumentation-client.ts`,
a dynamic import behind the build's DSN), both only through `initErrorTracking` in
`src/lib/error-tracking/error-tracking.ts` with the shared options and scrubber (a guard test fails on any other
`init(`). **Its own GlitchTip project** (e.g. `school-erp-website`, platform Next.js) and DSN.
Events carry no user: the site has no sign-in.

Its variables (`apps/website/.env.example`): `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT`,
`NEXT_PUBLIC_SENTRY_RELEASE` (baked in at build — the Docker image takes them as build args), and at
run time `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` (falling back to the public ones).
Off without a DSN; a build without `NEXT_PUBLIC_SENTRY_DSN` has no browser SDK at all.

**The tunnel (T16):** the browser never talks to GlitchTip. `@sentry/browser` is started with
`tunnel: '/error-reports'` (`ERROR_TUNNEL_PATH`), so it posts each report to the website's own
origin, and the website's server forwards it (`src/lib/error-tracking/error-tunnel.ts`, `src/app/error-reports/route.ts`).
The pages' CSP stays `connect-src 'self'` with a browser DSN too, and GlitchTip needs no public
address — on a server the website reaches it over the internal network. The tunnel:

- forwards **only** envelopes whose header names the build's own DSN — the same host, public key
  and project as `NEXT_PUBLIC_SENTRY_DSN`; any other is a 403 and goes nowhere;
- forwards **only** to the GlitchTip the server's env names: `SENTRY_DSN`'s host (e.g. GlitchTip's
  internal address) for the browser DSN's project, else the browser DSN's own host — never an
  address taken from the request. The upstream address carries `?sentry_key=<the browser DSN's
  public key>`, as Sentry's own tunnel examples post, so GlitchTip authenticates the report by the
  query as well as by the envelope's header;
- refuses a declared length over **256 KB** before reading (413), stops reading a body that grows
  past it (413) or takes over 10 s (408), refuses a compressed body (415), allows 60 reports a
  minute per visitor and **300 a minute in all** (both checked together, so many addresses can't
  flood GlitchTip; 429), and gives GlitchTip 5 s (then 502 — the SDK drops the report; the page
  never notices);
- sends on nothing from the visitor's request but the envelope (no cookie, no address);
- without a browser DSN is a 404.

So the website's builds for dev, testing and prod **may now get their `NEXT_PUBLIC_SENTRY_DSN`**
(the website's own project). CI's "GlitchTip down" smoke legs build it with the unreachable DSN, and
`apps/website/e2e/02-error-tracking-no-effect.spec.ts` checks no `Server-Timing`, `sentry-trace` or
`baggage` reaches a page response or a browser request.

**The debug route:** `GET /debug/errors/server-error` throws on purpose (a server error, captured
through `onRequestError`), only with `ERROR_TEST_ROUTES=1` and `SENTRY_ENVIRONMENT` named `local` or
`dev`; anywhere else it is a plain 404. Browser reports are checked by causing any client error on a
page and watching it arrive through the tunnel. **The tunnel is confirmed by one real report on dev**
(T20, when the website is deployed): cause a browser error on a dev page and see it in the
website's GlitchTip project, which proves the upstream address, the `sentry_key` and the internal
network end to end — the unit tests and the smoke's DSN-refusal spec can't.

**ERP problems** (`src/lib/erp/erp.ts`): an unavailable ERP — timeout, network, a bad answer, the key
refused, a 5xx, a cached answer past its age limit (`stale`) — is one JSON log line and, with
tracking on, one message tagged `erp_reason`, `erp_route` (the route template, never an id) and
`erp_status`. Never the key, a body or a visitor's address. Reported **once**: the `ErpError` a page
then throws is logged by `onRequestError` but not captured again.

## The debug routes (break it on purpose)

Only when `ERROR_TEST_ROUTES=1`, and **never on testing or prod**: the API and the web server refuse
to start with the flag unless `SENTRY_ENVIRONMENT` is named `local` or `dev` (an unset environment
could be prod, so it is refused too). Without the flag the API never registers the route (404) and
the web build has no such page (the plain not-found). Both need the **System admin** (the API route
also declares `core.roles.manage`, an administrator's key, for the guard). The web page needs the
flag **at build** (`page.debug.tsx`) and at run time.

- **API** — `GET /__debug/errors/:kind` for the kinds that only throw, `POST` (`@NotAudited`) for the
  two that run a failing job, since each adds one `job_runs` row:

  | kind | method | what happens | in GlitchTip |
  |---|---|---|---|
  | `server-error` | GET | a plain thrown `Error` → 500 | yes |
  | `db-error` | GET | an invalid Prisma query → 400 `PRISMA_VALIDATION`, as always | yes, without the query |
  | `coded-4xx` | GET | a `CodedException` 409 | **no** — proves 4xx are left out |
  | `masked-message` | GET | an error whose message holds a fake national ID, email and phone | yes, masked |
  | `job-error` | POST | runs a scheduled job that throws; answers 200, the run is `failed` | yes, tagged `job` |
  | `job-constraint` | POST | runs a job that breaks a CHECK constraint (a temporary table in one `DO` block, a fake row) | yes, the first line only — no row |

- **Web** — `/en/__debug/errors` (`/ar/…`): buttons that throw in the browser (a render crash the
  error boundary catches), reject a promise, call each API kind (showing the status it answered) and
  throw in a server component (`?throw=server-component`). The folder is
  `app/[locale]/(debug)/%5F%5Fdebug` because Next treats a folder starting with `_` as private; the
  file is `page.debug.tsx`, a page only when the build has `ERROR_TEST_ROUTES=1`.

Check in GlitchTip that each appears **once**, with the environment and release, that `coded-4xx`
doesn't appear, and that the masked message shows `[national-id]`, `[email]` and `[phone]`.

## Source maps

So stack traces show `src/…ts(x)` files and lines instead of built ones. Each build uploads its maps
**only when `SENTRY_AUTH_TOKEN` and `SENTRY_URL` are set** (plus `SENTRY_ORG`, `SENTRY_PROJECT`);
otherwise it skips them and says so. **An upload never fails a build**: a missing setting or a
failed upload is a warning.

- **API** — `pnpm --filter api build` runs `apps/api/scripts/upload-sourcemaps.sh` after
  `nest build`: `sentry-cli sourcemaps inject` (a debug ID in each `dist` file and its map) and
  `sourcemaps upload`, under `SENTRY_RELEASE`. The Docker image takes `--build-arg SENTRY_RELEASE`,
  `SENTRY_URL`, `SENTRY_ORG`, `SENTRY_PROJECT` and the token as a build secret
  (`--secret id=sentry_auth_token,env=SENTRY_AUTH_TOKEN`), so it never lands in a layer. The maps
  hold no source text (`sourcesContent`), only positions.
- **Web** — with the token set, `next.config.ts` turns on browser source maps with Turbopack's own
  debug IDs, and `pnpm --filter web build` runs `apps/web/scripts/upload-sourcemaps.sh`: upload
  `.next/static` under `NEXT_PUBLIC_SENTRY_RELEASE`, then **delete every map** and its
  `sourceMappingURL` comment — on exit, whatever happened (a trap), so no map is ever served. Not the Sentry plugin (`withSentryConfig`):
  with Turbopack it added a second debug-ID line to every chunk and its uploaded maps were one line
  off.

Checked locally on 2026-12-01: API frames resolved to `src/core/diagnostics/debug-errors.service.ts`
and the right lines; browser frames to `src/core/diagnostics/components/debug-errors-panel.tsx` and
the right lines. GlitchTip builds its lookup cache on the first event of a new build, so the very
first event after an upload may still show built file names.

## Stopping it and wiping its data

```bash
docker compose -f deploy/glitchtip/docker-compose.yml down       # stop, keep the data
docker compose -f deploy/glitchtip/docker-compose.yml down -v    # stop and delete its volumes
```

`down -v` removes only this compose project's volumes (`school-erp-glitchtip_pg-data`,
`school-erp-glitchtip_uploads`). Never `docker volume prune`.

## On the server (later)

The owner runs it on the VPS's dev environment first (`deploying-to-vps`): its own Coolify service
from the same compose, behind Cloudflare and Traefik on its own subdomain, with a real
`EMAIL_URL` for alerts and `TRUSTED_PROXIES=cloudflare,private` (GlitchTip 7). Project alerts go by
**email** to the project's team and to **webhooks** (GlitchTip 7 also posts to Slack incoming
webhooks), and can be limited to one environment. Each environment sets its own
`SENTRY_ENVIRONMENT`; images are built once, so `SENTRY_RELEASE` is the image's git SHA.
