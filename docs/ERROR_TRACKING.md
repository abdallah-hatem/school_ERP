# Error tracking (GlitchTip)

Errors from the API and the web app go to **GlitchTip, self-hosted on our own server** (owner,
2026-12-01). GlitchTip speaks the Sentry SDK protocol, so the apps use the official
`@sentry/nestjs` and `@sentry/nextjs` SDKs; the error data never leaves our server.

**Off by default.** Without a DSN nothing is initialised and nothing is sent — CI, every test run
and any machine that doesn't set one. The browser doesn't even download the SDK.

## What is captured

| Where | What | Not captured |
|---|---|---|
| API | unhandled errors and every **5xx** answer, through the one `AllExceptionsFilter`; failed scheduled jobs (`JobRunner`); outbox deliveries marked **dead** | any **4xx** — a `CodedException` with a 4xx status is an expected refusal |
| Web, browser | crashes caught by the error boundaries (`error.tsx`, `global-error.tsx`, through `useErrorReference`), uncaught errors, unhandled promise rejections | a boundary error that came from the server (it has a `digest`): the server already sent it |
| Web, server | errors in server components, server actions, route handlers and the proxy (`onRequestError`) | — |

Every event carries:

- `environment`: `local`, `dev`, `testing` or `prod` (`SENTRY_ENVIRONMENT`);
- `release`: the git SHA (or version) the build was made from (`SENTRY_RELEASE`);
- API: `error_code` (the envelope's code), `status_code`, `method` and `route` — the **route
  template** (`/hr/employees/:id`), never the raw URL with its ids; jobs: `job`; dead deliveries:
  `event_name`, `listener`, `delivery_id`;
- web: `route` (`/[locale]/employees/[id]`), `route_type` and the `reference` code the error screen
  shows (server: Next's digest; browser: the `C-…` code), so a code a person quotes finds the event;
- the signed-in user as `{ id }`, and their role keys in the `user_roles` tag (GlitchTip keeps only
  the id of a user object).

**Tracing and session replay are off.** GlitchTip supports performance tracing (transactions and
spans); we keep it off for now (no `tracesSampleRate`, so the SDKs don't create spans). Its docs
don't list session replay, and we never add the replay integration. Turning tracing on later is one
option in `errorTrackingOptions` plus a sample rate.

## What is scrubbed

One pure function, `scrubEvent` (`packages/shared/src/error-tracking.ts`), is the `beforeSend` of
both SDKs, and `scrubBreadcrumb` their `beforeBreadcrumb`. Both SDKs are initialised only through
`errorTrackingOptions()`, and a guard test in each app fails on any other `init(`. It:

- drops request bodies, cookies, and every header but `user-agent` (so `authorization` goes);
- drops query-string values and keeps the keys (`?q=Mona&page=2` → `?q=&page=`), in `query_string`
  and in the URL;
- drops local variables (`includeLocalVariables: false`, and `vars` removed from every frame) and
  `extra`;
- drops breadcrumbs' data; keeps their category, and their message only when it holds no field
  values (plain words only: no digits, quotes, `=`, `:`, `@` or Arabic text);
- sets the user to `{ id, roles }` only — no name, email or IP (`sendDefaultPii: false`);
- masks, in error messages, log messages and tag values: 14-digit numbers (national IDs) →
  `[national-id]`, IBAN-looking strings → `[iban]`, emails → `[email]`, phone numbers → `[phone]`.

The API also never sends a Prisma validation error's message — it prints the whole query with its
values — only its first line and the stack (`reportable()` in the filter). Such an error is now a
500 (our bug), not a 400.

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

`apps/api/.env`:

```bash
SENTRY_DSN=http://<api key>@localhost:8010/1
SENTRY_ENVIRONMENT=local
SENTRY_RELEASE=$(git rev-parse --short HEAD)   # or leave unset locally
ERROR_TEST_ROUTES=1                            # only to use the debug routes below
```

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
origin when `NEXT_PUBLIC_SENTRY_DSN` is set (`src/lib/security-headers.ts`). On a server GlitchTip
must be reachable from the users' browsers on that origin.

## The debug routes (break it on purpose)

Only when `ERROR_TEST_ROUTES=1`, and **never on testing or prod**: the API and the web server refuse
to start with the flag unless `SENTRY_ENVIRONMENT` is named `local` or `dev` (an unset environment
could be prod, so it is refused too). Without the flag the API never registers the route (404) and
the page is the plain not-found. Both need the **System admin**.

- **API** — `GET /__debug/errors/:kind`:

  | kind | what happens | in GlitchTip |
  |---|---|---|
  | `server-error` | a plain thrown `Error` → 500 | yes |
  | `db-error` | an invalid Prisma query → 500 | yes, without the query |
  | `job-error` | runs a scheduled job that throws; the request answers 200, the job run is `failed` | yes, tagged `job` |
  | `coded-4xx` | a `CodedException` 409 | **no** — proves 4xx are left out |
  | `masked-message` | an error whose message holds a fake national ID, email and phone | yes, masked |

- **Web** — `/en/__debug/errors` (`/ar/…`): buttons that throw in the browser (a render crash the
  error boundary catches), reject a promise, call each API kind (showing the status it answered) and
  throw in a server component. The folder is `app/[locale]/(debug)/%5F%5Fdebug` because Next treats
  a folder starting with `_` as private.

Check in GlitchTip that each appears **once**, with the environment and release, that `coded-4xx`
doesn't appear, and that the masked message shows `[national-id]`, `[email]` and `[phone]`.

## Source maps

So stack traces show `src/…ts(x)` files and lines instead of built ones. Each build uploads its maps
**only when `SENTRY_AUTH_TOKEN` and `SENTRY_URL` are set** (plus `SENTRY_ORG`, `SENTRY_PROJECT`);
otherwise it skips them and says so.

- **API** — `pnpm --filter api build` runs `apps/api/scripts/upload-sourcemaps.sh` after
  `nest build`: `sentry-cli sourcemaps inject` (a debug ID in each `dist` file and its map) and
  `sourcemaps upload`, under `SENTRY_RELEASE`. The Docker image takes `--build-arg SENTRY_RELEASE`,
  `SENTRY_URL`, `SENTRY_ORG`, `SENTRY_PROJECT` and the token as a build secret
  (`--secret id=sentry_auth_token,env=SENTRY_AUTH_TOKEN`), so it never lands in a layer. The maps
  hold no source text (`sourcesContent`), only positions.
- **Web** — with the token set, `next.config.ts` turns on browser source maps with Turbopack's own
  debug IDs, and `pnpm --filter web build` runs `apps/web/scripts/upload-sourcemaps.sh`: upload
  `.next/static` under `NEXT_PUBLIC_SENTRY_RELEASE`, then **delete every map** and its
  `sourceMappingURL` comment, so no map is ever served. Not the Sentry plugin (`withSentryConfig`):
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
