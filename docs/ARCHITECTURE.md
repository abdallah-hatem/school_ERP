# Architecture

Stack: NestJS + Prisma + Postgres (backend), Next.js App Router + Tailwind + shadcn/ui + Zustand
(frontend), Docker. Conventions follow the `building-backends` and `building-frontends` skills;
the differences are listed in `CLAUDE.md`.

## Deployment model

- **One codebase, one Docker image per app** (owner, 2026-12-05): the API (`Dockerfile.api`), the
  ERP (`Dockerfile.web`, T20) and the school website (`Dockerfile.website`). Each image has its own
  version (e.g. `api-v1.4.0`, `web-v1.4.0`, `website-v1.2.1`) and is built and rolled out only when
  its app (or something it uses, like `packages/shared`) changed: a small website fix rebuilds and
  redeploys the website alone, and the ERP and API keep running untouched. The website and the API
  never have to ship together: their contract is versioned (`/internal/website/v1`, below).
- **One deployment and one database per school.** Each school runs the same images with its own
  database and its own config (`deploy/schools/<school-slug>.env`).
- **Each school has its own VPS** (one Postgres server with that school's database, one app
  container set), paid for and owned by the school and run by us (Hosting model below).
- **No `school_id`.** A database only ever holds one school.
- **No branches/campuses for now.** If a multi-branch school comes, `branch_id` is added as paid
  work. Keeping all data access in repositories keeps that change contained.
- **Migrations run per school** as a release step (Coolify's pre-deployment command; rolling out a
  version goes school by school and stops on the first failure) — never in the container's start
  command.
- **Backups per school**, so one school can be restored without touching others.
- **Hosting model, every school** (owner, 2026-11-28, 2026-12-02, 2026-12-03): each school has
  **its own VPS, paid for and owned by the school**, not on its premises. **We set it up and
  maintain it** (updates, backups, monitoring) and are responsible for it. Every school so far
  follows this model. The server only ever receives the **built image, never the source**.
- Track which version of each app each school runs.

## Hosting (VPS)

Setup follows the `deploying-to-vps` skill (Coolify + Traefik + Cloudflare, hardened server,
backups proven by a restore).

### Server

- **One Contabo VPS, rented from day one, on a monthly term: Cloud VPS 6** (owner, 2026-12-13) —
  6 vCPU / 12 GB / 100 GB NVMe. One size above the first plan (4 / 8) because GlitchTip shares the
  server with the three environments. Contabo doesn't allow downgrades, so start small and upgrade.
- **EU region.** Measured ping from Egypt to Contabo EU: ~61 ms.
- **The first month is a trial.** We use it to measure speed and stability from Egypt. If it isn't
  good enough, we move to another provider or region before the first school goes live. The setup
  is portable: same images, same Coolify setup, restore the databases from backup, repoint DNS.

### Environments on the server

| Environment | Deployed from | Data | Used by |
|---|---|---|---|
| **dev** | every merge to the `dev` branch, automatically | seeded fake data, reset freely | developers + operations testing each ticket |
| **testing** | every merge to the `testing` branch (a PR from `dev`), automatically | realistic fake data at real volume (the first school's size: ~700 employees, ~5,000 students, a full year of payroll and payments) | operations QA, the school's review before a release, speed and load tests |
| **prod** | the `production` branch (one versioned image per app), one deployment per school | real school data | the schools |

- **No separate demo branch** (owner, 2026-12-05: the `demo` branch was deleted). Client demos
  run from `dev` (or `testing`) after a demo dry run.
- **Each environment is its own Coolify project** with its own containers, env vars and databases.
- **Prod has its own Postgres container.** dev and testing share a separate one. A heavy test can
  never touch a school's data.
- **No real student data in dev or testing**, ever. Fake data only.
- **dev and testing get resource limits** (CPU/RAM per container) so they can't starve prod.
- **Images are built in CI** (GitHub Actions) and pushed to a registry (GitHub Container Registry).
  The server only pulls and runs them, so builds never compete with the schools for CPU.
- **Domains: the school's own domain** (owner, 2026-12-02: we have no domain of our own). Everything
  sits under one `erp` name so it never mixes with the school's website or email: prod at
  `erp.<school-domain>`, dev at `dev.erp.<school-domain>`, testing at `testing.erp.<school-domain>`.
  The school's IT adds **two DNS records once**: `erp` and `*.erp`, both pointing at the server, so
  later names need nothing more from them. dev and testing are `noindex` and behind a login.
- **The school's public website is the fourth app** in each environment (Planned, owner 2026-12-03;
  spec `docs/specs/2026-12-03-recruitment.md`): `apps/website`, its own image and Coolify app, on the
  environment's Docker network beside the API it calls (Public website below). Its careers pages
  will live at **`<school-domain>/careers`**; until the rest of the website is live the same app runs
  at **`careers.<school-domain>`** — one more DNS record from the school's IT, proxied by Cloudflare —
  and when it moves, `careers.<school-domain>/*` answers a 301 to the same path on
  `<school-domain>` (the paths are identical on both hosts, so the move is a host change only).
  dev and testing websites use the existing wildcard: `website-dev.erp.<school-domain>` and
  `website-testing.erp.<school-domain>`, `noindex` and behind basic auth. Taking the school's apex
  domain over from its current website is the school's decision, when the rest of the website exists.
- **Error tracking has no public address** (owner, 2026-12-02): the API and web server send to
  GlitchTip over the server's internal network; browsers send to the app's own origin and the web
  server forwards (GlitchTip's tunnel, built with the server setup); we open GlitchTip's screens over
  SSH. Its container is capped like dev and testing.
- **One server for all three environments** (owner, 2026-12-02; replaces "prod gets its own server").
  dev, testing and prod share it, dev and testing capped. **dev and testing stay as long as we need
  them and are taken down when we no longer do**, leaving the server to prod (and GlitchTip). Without
  them, features are checked on CI and a short-lived testing environment (fake data, caps) is started
  only for a release check, then stopped. Size the server for prod at the first school's size (~700
  employees, several thousand students).

### Network and speed

- **Cloudflare proxy on from day one** for every environment, even for pages that are never cached.
  The TCP/TLS handshakes happen at a nearby Cloudflare data center, and Cloudflare carries traffic to
  the server over its own network on warm connections. That avoids the slow, lossy direct route
  from Egypt to a European server.
- **Cache only static files** (JS, CSS, fonts, images). **Never cache pages:** everything is
  per-user, and a cached page could show one user's data to another. The public website follows the
  same Cloudflare rule: its pages are the same for everyone, but they stay dynamic (each carries its
  CSP nonce) and the brief caching happens on the website's own server (Public website → Caching).
- **Postgres on the same server** as the app, so queries don't pay a network round trip.
- **App habits that matter more than the server:** paginate lists, index filtered columns, run
  independent queries with `Promise.all`, avoid N+1 queries, build heavy reports in the background,
  give every route a `loading.tsx`, and keep JS bundles lean.
- **Measure from Egypt, through the proxy, on `testing`** with realistic data. Target: common actions
  (open the student list, record a payment, enter marks) feel instant on click and finish in under
  ~1 s. Measure again whenever a school is added.

### Backups and monitoring

- **Each school's database and uploaded files are backed up nightly** to storage off the server:
  **the school's own server** (owner, 2026-11-29), reached over an encrypted connection; the school
  provides the space (~50 GB to start) and the access. Only that one copy for now — a second place
  (e.g. Cloudflare R2) is added if we find we need it. A night whose copy fails (their server off or
  unreachable) alerts us and the copy is re-sent.
- **A backup counts only once a restore has been tested:** restore into a throwaway database and
  compare row counts. Do this before the first school goes live, then regularly. Restore the
  database and the uploads together (or the database first): recruitment's nightly orphan-CV sweep
  refuses to run when the database knows none of the stored CVs, but a partial mismatch within its
  limit (50 files or 10%) would still be swept.
- **Daily report on Telegram** (owner, 2026-12-01), sent from the server every morning at 9:00 AM
  Cairo time, one message per school deployment: the app's last 24 hours from the database (new or
  changed user accounts and roles, admins flagged; sign-ins by admins with their device; locked
  accounts; employees added or deactivated; penalties recorded and approved; payroll months approved;
  contract decisions) and the server's health (the health check that touches the database, last
  night's backup to the school's server, disk, memory, stopped or unhealthy containers, a pending
  restart). A failure of the report itself sends "report failed at line N"; no message means the
  server or Telegram was unreachable. Built from the `deploying-to-vps` daily-report template; the
  bot token lives only on the server and in local secrets.
- **Error tracking: GlitchTip, self-hosted** (owner, 2026-12-01; `docs/ERROR_TRACKING.md`) — the
  API's unhandled errors and 5xx answers (no 4xx but a query Prisma refused to build), failed jobs and dead outbox deliveries, and
  the web app's browser and server crashes, through `@sentry/node` and `@sentry/browser`, opt-in only
  (no default integration, no trace headers). It runs on our own server, so
  error data stays there. Off without a DSN. One shared scrubber runs before anything leaves: no
  request bodies, cookies, headers (but the user agent), query values, local variables or breadcrumb
  data, nor contexts beyond the runtime ones; the SDKs themselves collect no user data or IP
  (`dataCollection`); the user is `{ id, roles }` only; a Prisma error keeps its first line; national
  IDs, IBANs, emails, phone numbers and quoted rows are masked in messages. Tracing and replay are off.
  It never affects the app: off, nothing is loaded (bundles +0 bytes, same start-up); on, reports go
  after the answer and can't throw; CI reruns API e2e and the smoke specs with GlitchTip down.
- **Uptime monitor on each school's `/api/health`**, with alerts. Watch the server's CPU, RAM and
  disk, and upgrade before they become a problem.
- **`docs/SERVER.md`** records what is configured and why, and where each secret lives. Never the
  secret values themselves.

## Security

What protects the app beyond sign-in and permissions (2026-11-22). Sign-in itself: bcrypt
passwords, `httpOnly` `Secure` `SameSite=Lax` session cookies, refresh-token families, the
per-account lockout (Sign-in limits); every endpoint declares its permission (Permissions).

### Response headers

- **API** (`common/security/security-headers.ts`, helmet, set in `configureApp`):
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  (a JSON answer opened in a tab runs and loads nothing), `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Cross-Origin-Resource-Policy: same-site` (the web app — its own origin through the `/files`
  rewrite, or a sibling subdomain — still loads the logo and icons; other sites can't), no
  `X-Powered-By`. **HSTS only when the session cookies are `Secure`** (`COOKIE_SECURE`, default in
  production): a plain-http dev or CI server never sends it. The files routes keep their own policy
  (`default-src 'none'; style-src 'unsafe-inline'; sandbox`) and `nosniff`.
- **Web pages** (`src/proxy.ts`, `src/lib/security/security-headers.ts`): a **nonce-based CSP**, a fresh
  128-bit nonce per response, set on the response and on the render's request — Next reads the
  nonce from there and puts it on its own scripts, including the streamed reveal (`$RC`) and the
  RSC payload scripts. The policy (production; `<api>` = `API_PUBLIC_ORIGIN`, else `BASE_URL`'s
  origin):

  ```
  default-src 'self'; script-src 'self' 'nonce-<nonce>' 'strict-dynamic'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: <api>; font-src 'self'; connect-src 'self' <api>; worker-src 'self';
  manifest-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
  ```

  `'unsafe-eval'` is added in development only (React's dev tools). With error tracking on, our
  GlitchTip's origin (from `NEXT_PUBLIC_SENTRY_DSN`) joins `connect-src` (`docs/ERROR_TRACKING.md`). **Why `style-src
  'unsafe-inline'`**: React renders `style={…}` as inline style attributes (chart sizes, sidebar
  widths, branding colours) and a nonce can't cover an attribute; styles run no script, so the
  script policy stays whole. **No eval in the browser:** zod probes `new Function` when a schema is
  built, which the policy reports as a violation on every page, so `src/instrumentation-client.ts`
  sets `z.config({ jitless: true })` before any app code (same validation, no probe). Every page is dynamic (it reads the session cookie), which a nonce
  needs — a statically prerendered page would carry no nonce and its scripts would be blocked.
- **Every web response** (`next.config.ts` `headers()`): `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()`, no `X-Powered-By`.
- **The offline page** (`/offline.html`, a route handler outside the proxy) has its own policy:
  `default-src 'none'`, its one script by nonce, inline style, `data:` images. The service worker
  stores it with that header, so the stored nonce still matches its script.
- **Checked by:** `security.e2e-spec.ts` (API headers), `src/lib/security/security-headers.test.ts` and
  `src/proxy.test.ts` (the policy, the nonce on request and response), and the smoke spec
  `34-security-headers.spec.ts`: sign-in, the dashboard, employees, penalties, payroll, settings and
  activity load with the policy on the response, every inline script carrying its nonce, no
  `securitypolicyviolation` event, no console error, no broken image, the service worker registered.

### Rate limits

`@nestjs/throttler` behind our own guard (`common/rate-limit`), registered after `JwtAuthGuard` so
a signed-in caller is counted by user. Over a limit → **429 `TOO_MANY_REQUESTS`** in the usual
envelope, `params.count` = seconds to wait (EN/AR plural message in `errors.json`, which the web
app's `apiErrorText` shows), plus a `Retry-After-<bucket>` header. Counts are in memory — one API
process per school; a second replica would need a shared store.

**A whole school may share one public IP** (owner, 2026-11-22): staff
behind the school's office NAT. So nothing people do in normal use is counted per IP alone at a low
limit — the 8 AM rush, dozens of teachers signing in within minutes, must never lock the
staff out. Accounts are counted per account; the per-IP figures are high ceilings a NAT full of
staff never reaches and a script trying many accounts (password spraying) does.

| Bucket | Routes | Counted by | Default per 60 s | Env |
|---|---|---|---|---|
| `global` | every route but `/health` | the signed-in user | 300 | `RATE_LIMIT_GLOBAL` |
| `global` (signed out) | the sign-in page's calls, the logo, the app icons | client IP | 1200 | `RATE_LIMIT_GLOBAL_IP` |
| `auth` | `POST /auth/login` · `POST /account/password` · `POST /users/:id/password` | the email typed + IP · the user + IP · the target user + IP | 10 | `RATE_LIMIT_AUTH` |
| `authIp` | those three plus `POST /auth/refresh` and `POST /auth/logout` | client IP | 200 | `RATE_LIMIT_AUTH_IP` |
| `refresh` | `POST /auth/refresh` and `POST /auth/logout` | the session (a hash of its refresh token); IP without one | 60 | `RATE_LIMIT_REFRESH` |
| `heavy` | the payroll exports (`/accounting/payroll/:month/export`, `/hr/payroll-runs/:id/bank-sheet`, `/hr/payroll-runs/:id/cash-list/export`), logo and photo uploads | the user (IP signed out) | 20 | `RATE_LIMIT_HEAVY` |
| `website` | every `@ServiceKey` route, on the internal listener, **instead of** the buckets above | the applicant IP the website sends in `X-Applicant-Ip` (an IPv6 one by its /64), trusted only behind the key | submissions: **twice** `recruitment.limits.perIpPerHour` per IP and twice `…perIpEmailPerHour` per IP + email (settings, G-22); **600 stored applications** (answered 201) per **sliding hour** in total; reads: 600 per sliding minute per applicant IP (the website's own reads, without the header, as one) | `RATE_LIMIT_WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR`, `RATE_LIMIT_WEBSITE_READS_PER_IP_PER_MINUTE` |

The window is `RATE_LIMIT_TTL_SECONDS` (60); once over, the caller waits out the window. A
bucket's count spans all its routes (key = bucket + caller). A route names whose attempt it is
with `@RateLimit('auth', subject)` (the email is normalised like the lockout's). **Layers on
sign-in:** `auth` stops hammering one account from one place; the **per-account lockout** (5 wrong
in 15 min, the email alone, any IP) stops guessing one password from many places; `authIp` stops
one place trying many accounts. Why by user once signed in: every page the web app renders reaches
the API from the web server's own address, so counting by IP would make the whole school one
caller. Why the signed-out ceiling is high: every device at the school loads the sign-in page, the
logo and the app icons in the same few minutes. The e2e and smoke suites run with limits nobody
reaches (one test user on 127.0.0.1, much faster than a person — `test/setup-env.ts`,
`scripts/smoke.sh`); `security.e2e-spec.ts` sets its own limits and tests them (30 staff signing in
from one IP all get in; 11 rapid sign-ins on one email → 429).

### Who the client is (proxies)

- **`TRUST_PROXY`** (API, unset = none) is Express's `trust proxy`. Unset, the client IP is the
  socket's and `X-Forwarded-For` is ignored — a caller can't pick its own IP. Set it only where a
  proxy sets that header. `true` is refused at boot (it trusts any client).
- The web server forwards the browser's `X-Forwarded-For` and `CF-Connecting-IP` on its own API calls
  (`clientAddressHeaders` in `apiFetch` and the token refresh), so sign-in counts the person's IP,
  not the web server's.
- **`TRUST_CLOUDFLARE`** (default off): take the IP from `CF-Connecting-IP`, and only on requests
  whose socket peer is a trusted proxy. Safe **only** when the server's public ports accept nothing
  but Cloudflare (the `deploying-to-vps` firewall); otherwise anyone could send the header.
- **On a school's VPS** (Cloudflare → Traefik → web → API on Docker networks): `TRUST_PROXY=loopback,
  uniquelocal` and `TRUST_CLOUDFLARE=true`. Cloudflare is always in front (the switch stays
  because it is only safe behind the Cloudflare-only firewall).

### Sessions and the fetch cache (security review, 2026-11-23)

- **Refresh-token reuse grace** (`REFRESH_REUSE_GRACE_SECONDS`, default **10 s**, max 120): a rotated
  refresh token used again inside it — parallel requests refreshing with the same cookie — gets the
  **very pair its first use got**, never a new one. The successor refresh token is derived from the
  used one with HMAC-SHA-512 under the signing secret (`TokensService.successorOf`), so it can be
  given again without being stored in the clear; the access token is signed as of the rotation
  (`iat` = the token's `used_at`), so it is the same string too. A parallel refresh that loses the
  claim (the row's `used_at` is set first, inside the rotation's transaction) answers with the
  winner's pair. When the successor was itself rotated already (two tabs refreshing in turn), the
  replay follows the chain (up to 10 links) to the live token and answers with it, as of the rotation
  that issued it — two tabs never sign the user out. A revoked or broken link → 401, without
  revoking the sign-in. After the window a reuse is theft: the whole family is revoked (401).
- **Access tokens name their sign-in** (`fam`: the refresh-token family). A password change
  (`POST /account/password`) ends every other sign-in of the user — `core.user.sessions_ended` with
  `keepFamilyId`, after the change commits — and keeps the caller's. Their access tokens stop **at
  once** (L-1): every request loads the user with `password_changed_at` (the same read as before), and
  a token issued before it (`iat`) is accepted only while its family still has a live refresh token
  (`TokensService.stillValid`, one indexed lookup, only for such older tokens; the file middleware
  does the same). This also ends the old access tokens after a temporary password. The cut-off is
  the later of `password_changed_at` and `sessions_valid_after`, which deactivate and reactivate set:
  a reactivated user's tokens from before stay dead (their families were revoked). The other
  sign-ins' refresh tokens are revoked **inside** the password change's transaction (third review
  L2: `SessionRevocation`, which core/auth registers on start, since core/users can't depend on
  it); the `core.user.sessions_ended` event still follows for logging and other listeners. A token issued
  before `fam` existed (before 2026-11-23) can't say which sign-in it is: after a password change it
  is refused once, the caller included, who signs in again.
- **No per-user answer in Next's data cache.** Next 16 without `cacheComponents` (ours) caches no
  `fetch` by default, and `next: { tags }` alone doesn't opt in — but `apiFetch` doesn't rely on that:
  any request carrying a session is `cache: 'no-store'` and loses any `revalidate`
  (`withCachePolicy`, `apps/web/src/lib/fetch-cache.ts`). Tags stay, so a write's `updateTag` still
  refreshes the page, which then fetches afresh. Only public requests (the sign-in page's school name
  and logo, the app icons) may be cached. `fetch-cache.test.ts` guards it: the policy, no
  `use cache` / `unstable_cache` / route `revalidate` or `fetchCache` in `src`, no `cacheComponents`
  in `next.config.ts`, and no `fetch()` to the API outside `apiFetch` (and the token refresh).

### Uploads

- **Checked by their bytes** (`detectImageType`, the magic numbers: PNG, JPEG, WebP, an `<svg` root),
  never the name; the declared type must be an allowed one **and** agree with the bytes —
  a renamed file is refused with the usual 400 `INVALID_FILE_TYPE`. Size is capped while the file
  streams in (413 `FILE_TOO_LARGE`). Files are stored under a name we make and served with the type
  of what was detected, `nosniff` and the files policy.
- **SVG logos are converted to PNG on upload** (`svg-logo.ts`, sharp/librsvg): the longest side
  drawn at 1024 px; an SVG declaring entities, or one that can't be drawn, is refused (400). We chose
  conversion over sanitising because nothing needs the vector (the sign-in page shows a few hundred
  pixels; the app icons are PNGs drawn from it) and a sanitiser is a filter to keep up to date,
  while a PNG can't carry script, event handlers, `foreignObject` or external references. librsvg
  runs no script and loads no URL.
- **Logos stored as SVG before this** keep working, lazily: the logo route answers `….svg` with a
  PNG drawn on first request and kept beside it (`logo-<id>-svg.png`); the SVG is never served.
  The next upload replaces it with a PNG for good.

### Files follow their record

A stored file opens for exactly the people who may see the record it belongs to (owner,
2026-11-22). Only the logo and the app icons are public (`PUBLIC_FILE_FOLDERS`, their own routes).

- **A registry of folders** (`core/settings/files/file-folders.ts`, `FileFolders`): every other
  folder is registered by the module that owns its records, on start, with its `owner`, a
  `canOpen(user, url)` check, and optionally an extra `permission` and an `onOpen` hook. Core can't
  import a module (Module order), so the module registers — HR's `HrFileAccess`, like
  `HrAuditAccess` for the audit log.
- **One name check before anything** (`core/settings/files/file-names.ts`: `isSafeFolder`,
  `isSafeFileName`): `FileFolders.assertCanOpen`, `FileStorageService.pathFor` and the logo route
  refuse a folder or name no stored file can have — a NUL or other control character, a separator, a
  dot segment, over-long — with 404 before any query or disk access (a NUL reaching Postgres was a
  500). The API e2e `file-access` loops over the registry, so a new folder is covered too.
- **`GET /files/:folder/:name`** (signed in): an unknown folder, a missing extra permission, or
  `canOpen` saying no → **404**, the answer the record itself gives (never 403, so existence isn't
  confirmed). Headers stay `Cache-Control: private, no-store`, `nosniff` and the files policy.
- **`employee-photos`** → the employee: the photo is found through the stored link
  (`employees.photo_url`, indexed), never by taking the file name apart; it opens when
  `hr.employees.view` covers that employee for the user (their scope: all, own stage, own team,
  self) — the rule for opening the employee — **or when it is the user's own linked employee** (the
  avatar in their top bar, even without `hr.employees.view`). A replaced photo belongs to nobody: 404.
  Where a screen shows a photo the viewer may not open (a manager outside their scope on a
  profile), `PersonAvatar` falls back to the silhouette.
- **Sensitive documents** (contracts, medical, legal, investigations) register their folder the
  same way, with `permission` (an extra key on top of seeing the record; not held → 404) and
  `onOpen`, which records the opening in the audit log in a transaction of its own (a failed record
  refuses the opening). The first is **`contract-documents`** (2026-11-24): a notice letter, an
  early termination request or an end's attachment — PDF or PNG / JPG / WebP up to 5 MB, checked by
  their bytes (`checkDocumentUpload`, `%PDF-`; SVG refused). Uploaded with
  `POST /hr/contracts/:id/files` (it belongs to nobody — 404 — until a decision attaches it), it
  opens with `hr.contracts.view` covering the contract's employee, found through the stored link,
  and each opening is a `hr.contract.document_open` entry. The second is
  **`contract-signed-copies`** (2026-11-24): the pages of a contract's signed copy, up to 10 MB each,
  one `employee_contract_files` row per page (found by its unique `url`); a page removed (soft, with
  a reason) opens for nobody.
- **`contract-copies`** (contract templates spec, 2026-11-25), the third: the PDF of each printed contract copy,
  made by the API itself (never uploaded). It opens with `hr.contracts.view` covering the copy's
  employee — plus `hr.employees.view_salary` covering them for a copy that holds a salary — found
  through the stored link (`contract_copies.file_url`); each opening is a `hr.contract.copy_open`
  entry. The stored name is a random UUID; the download name is built from the record.
- **Uploads: small ones are Server Actions, large ones a Route Handler** (review of #290,
  2026-11-25). A Server Action's body limit applies to every action, the unauthenticated sign-in
  one included, so raising it for one upload lets anyone push that much at the app before signing
  in. The limit is therefore **3 MB** (`next.config.ts`: the 2 MB employee photo and school logo,
  which stay actions; Next's 1 MB default refused them). Larger uploads — a contract's signed copy
  page (10 MB) and a decision's letter (5 MB) — post to **`/api/upload/contracts/:id/<kind>`**
  (`app/api/upload/…/route.ts` → `src/lib/upload-proxy.ts`), which refuses before reading the
  body unless the request is same-origin, carries a session (an expiring access token is refreshed
  first) and is multipart with a `Content-Length` within that upload's cap (+64 KB envelope); then
  it streams the body to the API (never buffered whole), cutting it off past the cap. The browser
  side is `src/lib/upload.ts` (answers in `apiFetch`'s shape, so `callApi` handles it); a module
  lists its upload paths in `lib/uploads.ts`, not in its `apis.ts`. The trade-off: a second way
  into the API to keep in step with `apiFetch` (headers, language, refresh), in exchange for no
  large body on any unauthenticated route. The API still checks the session, permission, type and
  size of every file. A new large upload adds its kind to the route's list.
- **Nothing is stored where nobody could open it:** `FileStorageService.save` refuses an
  unregistered folder, and the unit guard `file-folders.guard.spec.ts` fails CI on a
  `files.save(<FOLDER>, …)` whose folder is neither public nor registered.
- **Checked by:** `file-access.e2e-spec.ts` (a stage head: their stage's photos, 404 for another
  stage's; self: own photo only; no permission: 404; signed out: 401; unknown folder: 404; the logo
  public), `file-folders.spec.ts` (the registry) and the guard.

### Contract PDFs (headless Chromium)

Printed contracts (spec `docs/specs/2026-11-24-contract-templates.md`, owner 2026-11-24) are made
on the server by `PdfRenderer` (`apps/api/src/common/pdf/`) with `playwright-core` and Chromium's
headless shell: the page is the shared renderer's HTML (`renderContractDocument`, escaped, the same
function and CSS as the web preview) served from memory, with **JavaScript off and every request
blocked** (fonts — IBM Plex Sans Arabic, Plus Jakarta Sans, OFL, bundled from `@fontsource` — and
the logo are data URLs; the page has its own `default-src 'none'` CSP). One browser is kept warm.

- **Limits:** at most `PDF_RENDER_CONCURRENCY` (2) renders at once; at most `PDF_RENDER_QUEUE_SIZE`
  (10) wait, each at most `PDF_RENDER_QUEUE_WAIT_MS` (30 s) — past either, 503 `PDF_RENDER_BUSY`
  before any render starts, so an abandoned request never keeps a copy later. A freed slot passes
  straight to the next waiter. A render over `PDF_RENDER_TIMEOUT_MS` (20 s) is stopped — its browser
  context closed, which aborts `page.pdf` — and only then is the slot freed; it answers 503
  `PDF_RENDER_FAILED` and nothing is kept.
- **Outside any transaction:** `POST /hr/contracts/:id/copies` is `@NotAudited` for this reason and
  records `hr.contract.copy_print` in the copy's own transaction. Its answer carries the PDF
  (base64), so the printer's own Print / Download / share is one `copy_print` entry, never also a
  `copy_open`.
- **The browser:** `PDF_CHROMIUM_PATH` names one; unset, playwright-core's own download is used
  (dev: `pnpm --filter api exec playwright-core install chromium-headless-shell`; CI installs it in
  the API e2e job). The image (`deploy/docker/Dockerfile.api`) leaves it unset and installs the
  headless shell with its libraries under `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`.
- **No Chromium sandbox (`--no-sandbox`, playwright's default):** the sandbox needs user namespaces
  or a setuid helper that a plain container doesn't grant. Accepted because the renderer only ever
  loads our own page — HTML built by the shared renderer with every text and value escaped, no user
  HTML — with JavaScript disabled and every network request blocked, in the API container running as
  the unprivileged `node` user. Revisit if a page ever loads anything the school or a user wrote as
  markup, or third-party content.
- **The image ships no source:** the run stage gets only `dist/`, `prisma/schema.prisma` +
  `prisma/migrations/`, `package.json` and the production `node_modules`.
- JSON bodies are accepted up to 1 MB (a template carries two texts of up to 200 KB).

### Scanning (`.github/workflows/security.yml`)

- **`pnpm audit --prod --audit-level=high`** on every PR, on `dev` and weekly — advisory
  (`continue-on-error`) while the known high findings (inside the Prisma CLI's config loader) wait
  for an upstream fix; make it blocking then.
- **gitleaks** on every PR (its commits), on `dev` and weekly (the whole history). Reviewed false
  positives are allowlisted by fingerprint in `.gitleaksignore` (test fixtures only — a real secret
  is rotated and removed from history, never allowlisted).
- **No Dependabot** (owner, 2026-11-22): removed — no automatic upgrade PRs. Dependency upgrades are
  done by hand; the weekly `pnpm audit` run is where known vulnerabilities surface, so read it and
  upgrade what it flags.

## Public website (`apps/website`) and the internal service API

Planned (owner, 2026-12-03; spec `docs/specs/2026-12-03-recruitment.md`, plan
`docs/plans/2026-12-03-recruitment-plan.md`). The school's public website is **a separate app, not
part of the ERP**: a generic product whose every school-specific word and picture comes from the
ERP. Its first part is the careers pages (recruitment, §12); home, about, news and admissions come
later as more of its modules.

```
 applicant's browser ──https──▶ Cloudflare ──▶ Traefik ──▶ website (Next.js)
                                                              │ server only, Authorization: Service <key>
                                                              ▼ the environment's Docker network
                                          API internal listener :INTERNAL_PORT  /internal/website/v1/*
 internet ──▶ Cloudflare ──▶ Traefik ──▶ API public listener :PORT  (/internal/* → 404: not there)
```

### The rule: no public ERP endpoint

- **The applicant's browser only ever talks to the website.** The website's **server** calls the
  ERP API **server-to-server over the environment's internal Docker network** (`ERP_INTERNAL_URL`
  = `http://<api-container>:<INTERNAL_PORT>`), never through Cloudflare or the public hostname.
- **Two listeners** (lead's decision, 2026-12-03, after the T8 security review). The API listens on
  `PORT` (public, behind Traefik) and on **`INTERNAL_PORT`** (the internal listener: no proxy
  routes to it, never published on the host). The `@ServiceKey` routes exist **only on the
  internal listener**; on it **nothing else** exists. So the separation doesn't depend on how a
  proxy is configured: a Traefik rule spelled wrong, an nginx that adds no `X-Forwarded-*`,
  Docker's userland proxy (which makes outside callers look like a private peer), a `StripPrefix`
  (`/apiinternal/…` → `/internal/…`) — all still reach only the public listener, where those routes
  aren't.
  - On the **public** listener every `/internal/*` path — any case (`/INTERNAL/…`), extra slashes,
    encoding — answers exactly like a route that doesn't exist: 404 `Cannot <METHOD> <url>`, the
    envelope's `NOT_FOUND`, even with a valid key.
  - On the **internal** listener anything but a `@ServiceKey` route (`/health`, `/hr/…`, `/files/…`)
    is the same 404.
  - Still checked there, as defence in depth: (1) a private socket peer (loopback, unique-local,
    RFC 1918) carrying no Cloudflare or proxy forwarding header; (2) the **service key**. Any
    failure is one **401 `SERVICE_KEY_INVALID`** (the cause is logged, never the key) — that code
    is answered on the internal listener only. §2's list of public things (sign-in, the sign-in
    page's name and logo, app icons, `/health`) doesn't grow.
- **How** (`app.setup.ts` → `startInternalListener`, `common/security/internal-listener.ts`): one
  Nest app, two HTTP servers over the same Express handler. The second server marks each request
  it receives (a symbol on the request object — no header or path can set it) before Express sees
  it, and the guards read the mark. Chosen over a second Nest app sharing the modules because that
  would run everything twice — scheduled jobs, the outbox, event listeners, a second database
  pool — and over a path filter in a proxy because the point is not to depend on one.
  `INTERNAL_PORT` is required when `WEBSITE_SERVICE_KEY` is set and must differ from `PORT`; unset,
  there is no internal listener (and so no service-key route anywhere).
- **`@ServiceKey('website')`** (built, T8) is a third kind of handler declaration beside
  `@Permission`, `@SignedIn` and `@Public`, checked by the same controller scans: exactly one
  declaration per handler, so a route can't take both a session and the key (E48); a `@ServiceKey`
  route must live under its caller's prefix (`SERVICE_KEY_ROUTE_PREFIX`: `/internal/website/v1/`),
  and nothing else may live under `/internal/`; and every write made with the key is `@Audited`
  (`permission-declarations.spec.ts`, `audit-declarations.spec.ts`).
- **The guards, in order** (`core/auth/service-key/`, registered in `app.module.ts`):
  1. `ServiceKeyGuard` — internal listener only: not a `@ServiceKey` route, or no key configured →
     404; misplaced route, forwarding header, public peer, missing or wrong key → 401
     `SERVICE_KEY_INVALID` (a session cookie there is never looked at); passed → the request
     carries `serviceCaller`. It runs before the rate limits so T9's `website` bucket trusts
     `X-Applicant-Ip` only on a request whose key already passed.
  2. `JwtAuthGuard` (skips `@ServiceKey` routes).
  3. `RateLimitGuard` — after the session guard on purpose: signed-in callers are counted per user
     (a whole school may share one IP). A `Service` header with no session is refused by the
     session guard as any bad credential is, before any service-key code runs.
  4. `PublicServiceKeyGuard` — public listener only, after the count: a `@ServiceKey` route → 404;
     `Authorization: Service …` on any other route → the plain **401 `UNAUTHORIZED`** of any bad
     credential, logged at debug only (no WARN flood from junk).
  5. `PermissionGuard` — a `@ServiceKey` route passes only with `serviceCaller` set.
  A `@ServiceKey` handler reached outside HTTP is refused (closed by default). The WARN line on the
  internal listener names the cause (`missing`, `wrong`, `public-peer`, `forwarded`,
  `not-a-service-route`), the method, path and peer — never the header or the key.
- **The peer is the TCP socket's** (`req.socket.remoteAddress`), never `req.ip`: with
  `TRUST_PROXY` set, `req.ip` follows `X-Forwarded-For`, which a caller writes. An IPv4 peer on a
  dual-stack socket (`::ffff:172.18.0.5`) counts as its IPv4 address. Private = 127/8, 10/8,
  172.16/12, 192.168/16, `::1`, `fc00::/7` (not CGNAT 100.64/10, not link-local). The headers that
  mean "a proxy was on the way": any `X-Forwarded-*`, `X-Real-Ip`, `Forwarded`, `Via`, any `CF-*`,
  `True-Client-IP`. The website's server sends none of them.

### The service key

- One random secret (≥ 32 bytes, at least 16 different characters) per school deployment per
  environment. The website holds it as `ERP_SERVICE_KEY`; the API accepts `WEBSITE_SERVICE_KEY` and,
  during a rotation, `WEBSITE_SERVICE_KEY_NEXT` (compared as SHA-256 digests with
  `timingSafeEqual`). The API's env validation refuses a short key, a placeholder (one repeated
  character, under 16 different ones), a next key equal to the current one, or a key without
  `INTERNAL_PORT` — naming the variable, never printing the value; **unset, `/internal/*` is 404**
  (a deployment without a website).
- Only the website's server reads it: `apps/website/src/lib/erp/erp.ts` is `server-only`, and a guard
  test fails on any other file reading the key or calling the ERP. It never reaches a browser, a
  bundle, a log or error tracking.
- **Rotation without downtime:** set `…_NEXT` on the API and redeploy; switch the website's key and
  redeploy; move the new key into `WEBSITE_SERVICE_KEY`, clear `…_NEXT`, redeploy the API. Yearly,
  when someone with server access leaves, and at once on a suspected leak. Where each lives:
  `docs/SERVER.md` (names only, never values).
- **Audit:** every write made with the key is an audit entry whose actor is the website — actor
  kind `service`, name `website` ("Careers website" / "موقع الوظائف") — with no IP or device of
  the applicant. Reads aren't recorded (§9), like every other read.
- **Rate limits (built in T9):** the `website` bucket in `common/rate-limit`
  (`website-rate-limit.pure.ts`), a backstop behind the website's own, stricter limits. A
  service-key request on the internal listener is counted there **instead of** in `global` (which
  would count every applicant as the website container's one address): `RateLimitGuard` sees
  `serviceCaller` — set only by `ServiceKeyGuard`, which runs first — and reads `X-Applicant-Ip`,
  which means nothing anywhere else. Not one IP address (empty, a list, a port, a zone id) → 400
  `VALIDATION_FAILED` (`params.fields`: `X-Applicant-Ip`); required on a submission. **The website
  must send it on every read and submission a visitor's request causes** — only its own background
  reads (a cache refresh) go without, and count together as the website's own. In memory,
  **sliding** windows (the last 60 minutes, G-12); an IPv6 applicant counts by their /64.
  - A submission is checked in **two phases**: before its body is read, the per-IP and total
    windows are only looked at (a full one → 429 at once, nothing counted); once its JSON part is
    read, per IP, per IP + email (the email hashed, never kept) and total are counted in **one
    all-or-none step** — a request refused at the email window uses up nothing. A body that can't
    be read (over the cap, cut off) counts per IP only.
  - **The total counts stored applications only** (lead, 2026-12-03): it protects the disk, so a
    submission keeps its place only when it is answered 201; a 404, 409, 400, 413 or 5xx gives it
    back after its answer. Garbage never uses up the total; the per-IP window still limits it.
  - A refused request is never counted, so one applicant over their limit never uses up the total
    — and never causes a 429 for anyone else.
  Over → 429 `TOO_MANY_REQUESTS`, `params.count` seconds and `Retry-After`. Figures in the Rate
  limits table; the per-IP ones are twice Settings → Recruitment's (read per request, through
  `WEBSITE_LIMIT_SETTINGS`, which recruitment provides — common knows no module). Only a
  `serviceCaller` of `website` is counted here.
- **The internal listener's own limits:** `INTERNAL_REQUEST_TIMEOUT_MS` (60 s, a whole request, the
  upload included) and `INTERNAL_HEADERS_TIMEOUT_MS` (10 s), checked every second — past either,
  408 and the connection closed. At most **10 submissions in flight** at once (each may hold
  5 MB + 64 KB in memory); one more → 503 `SERVICE_BUSY` with `Retry-After: 5`, which the website
  retries.
- **For the website (built in T16, used by T18), the same rules on its side**
  (`apps/website/src/lib/security/rate-limit.ts`, `modules/careers/apply/submission.ts`): its own submissions total counts
  stored applications only (an answer of 201 from the ERP), it keys an IPv6 visitor by their /64,
  and it buffers a body only within the same caps (5 MB + 64 KB, `Content-Length` checked before
  reading, the body read within 60 s). **At most 10 uploads held in memory** in the process — the
  11th is a 503 `SERVICE_BUSY` with `Retry-After`, before a byte is read — and 2 per visitor (429).
  **G-25 (lead, 2026-12-03):** when the ERP is unavailable or busy (`ERP_UNAVAILABLE`,
  `SERVICE_BUSY`) all three counts are given back — an outage never uses up an applicant's tries;
  the applicant's own errors (400, 409, 413) still count per IP and per IP + email.

### The internal port and the proxy

The separation is the app's (two listeners), not the proxy's. What the server setup must do:

- **Never route to `INTERNAL_PORT`**: no Traefik router, label or service in Coolify points at it;
  the API's public router targets `PORT` only.
- **Never publish it**: no host port mapping for the API at all (Coolify's "Ports Exposes" only).
  The website reaches it by container name on the environment's Docker network.
- **The website's port is never published either**: it is reached only through Traefik (Coolify's
  "Ports Exposes" only, no host port mapping), so every connection it gets comes from Traefik, and
  it runs with `TRUST_PROXY=1` — the visitor is the last `X-Forwarded-For` hop, the one Traefik
  appends (`lib/security/visitor-ip.ts`). Without `TRUST_PROXY` (a website reached directly) it ignores
  `X-Forwarded-For` and uses the socket's own peer. To be recorded in `docs/SERVER.md` when the
  server is set up (T20), with the checks below.
- **Checked on dev when T20 deploys the website**, from outside: `curl -i` on
  `https://dev.erp.<school-domain>/api/internal/website/v1/jobs`, the same with `/INTERNAL/`,
  `//internal/` and `/apiinternal/website/v1/jobs` → 404 each (no `SERVICE_KEY_INVALID` ever seen
  from outside); `nc -z <server-ip> <INTERNAL_PORT>` from outside → refused; the website's pages
  load (it reaches the internal listener inside). Recorded in `docs/SERVER.md`.

### The internal API (v1)

`GET /school` (name, default language, logo version, address, careers intro, privacy notice and its
version, CAPTCHA switch, the G-22 limits) · `GET /school/logo` (a PNG of at most 1024 px: a raster
shrunk to fit, an SVG drawn by the sign-in logo's own `svgToPng` — entity declarations refused, the
density from its declared size; converted once per logo, a failure remembered and answered 404;
`ETag` and `X-Logo-Version` name the version, `Cache-Control: private, no-cache`) ·
`GET /jobs?page&limit` (open and accepting, newest published first, `limit` ≤ 50 — 51 is a 400 —
and `page` ≤ 1000) ·
`GET /jobs/:publicId` · `POST /jobs/:publicId/applications` (multipart: the JSON part, then the CV,
up to 5 MB). Built in T9: `modules/recruitment/website-api/`. Contract: zod schemas in
`packages/shared/src/recruitment/website-api.ts`, imported by both apps; the website validates every
answer. Each shape is built twice by one factory: **strict** for the ERP's own output check (an
answer with a key the contract doesn't name fails its specs, so nothing internal slips out), and
**strip** for the website (`websiteReadSchemas`, read through `readErpAnswer` only): a key the
website doesn't know is dropped, not refused, because the two apps ship independently and v1 only
grows (owner, 2026-12-05; CONVENTIONS → Website contract). The answers are built key by key from the
contract, from a `select` of only those columns, never a row.

- **The submission's body** is read by `ApplicationUploadGuard` — a guard, so it runs after the key
  and the rate limits (G-9: abuse first) and before the interceptors, so the upload streams
  **outside** the `@Audited` request transaction (a slow applicant never holds a database
  connection or meets the transaction's time limit). Streamed (busboy), never to disk: a
  `Content-Length` over 5 MB + 64 KB is a 413 before a byte is read — and so before the job's
  checks — and a body that grows past it stops being read there (413, connection closed); the CV is kept to one byte past 5 MB, so intake answers
  413 for it **in G-9's order** (after the job's 404 / 409); a JSON part over 64 KB, not JSON or
  missing is a 400 on `application` — also after the job's checks.
- **The submission's id (G-26, lead 2026-12-03):** the website sends `Idempotency-Key: <UUID>`, made
  once per form submit and the same on every retry of it. The ERP remembers it with the application
  it reached — the new one it stored, or the one it counted "applied again" (G-6) — in
  `recruitment_submissions` (the id as primary key, removed with the application), and answers a
  repeat of the same key with the same 201 and **no change at all**: no second application, no
  second "applied again", no CV kept, nothing audited — whether the first is long done or still
  being stored (the job's row lock orders the two; the primary key is the last guard). So the
  website may retry a submission whose answer it never got (a timeout) and an applicant's double
  click counts once. Optional while T18 isn't built; anything but one UUID → 400
  `VALIDATION_FAILED` (`params.fields`: `Idempotency-Key`).
- **Audit:** `@Audited('recruitment.application.submit', 'recruitment.application.applied_again')`
  — a handler whose one write is one of several actions names them all; one must be recorded. **Never exposed:** notes, ratings, stages, applicant
counts, internal ids, drafts, archived jobs, CVs, any applicant's data (no route reads an
application back). Within v1 the API only **adds** fields; removing or renaming one, or changing
what it means, is a new version path (`/v2`), so an older website image keeps working during a
rollout. Details: the spec → The internal API contract.

### `apps/website` itself

- **Next.js 16 app router**, its own `package.json`, Docker image (`deploy/docker/Dockerfile.website`,
  standalone output, no source shipped) and Coolify app. It may import `packages/shared` (types, zod
  schemas, locales, tokens) and nothing from `apps/web` or `apps/api`.
- **Folders:** `src/app/[locale]/…` (routes only, thin) · `src/modules/<name>/` (`careers` first:
  `pages/`, `components/`, `lib/`, `apis.ts` server-only, `apply/` — the application form's route
  handlers, form token and submission order —, `i18n/`) · `src/shared/` (its small UI kit, the
  header and footer with the school's name and logo, the language switch, and `lib/` for shared
  helpers such as `seo.ts`) · `src/lib/`, server plumbing in folders by concern: `erp/` (`erp.ts`,
  the school profile and logo, the ERP health check), `security/` (security headers, rate limiting,
  body limits, the visitor's address), `error-tracking/` (the SDK start, the GlitchTip tunnel, the
  debug routes). No file sits directly in `src/lib/` (`src/test/lib-folders.guard.test.ts`): code
  one module uses lives in that module. **No `core/`:** in `apps/web`
  that layer is the signed-in foundation (auth, permissions, notifications, settings), which a public
  site has none of. The same lint boundaries apply (`modules/` through `index.ts`; `shared/` and
  `lib/` never import `modules/`), checked by lint and dependency-cruiser.
- **i18n:** `/<lang>/…` with `en` and `ar` (`dir="rtl"`), identical key sets, the same plural forms
  and lint rule as `apps/web`, logical classes only. `/` goes to the school's default language. No
  cookie remembers the language: the address carries it.
- **No cookies, no analytics, no third-party scripts or origins** (GUESS): nothing to consent to,
  nothing that sees an applicant but us.
- **Security headers:** a nonce CSP per response like `apps/web`'s, but narrower — `connect-src
  'self'`, `form-action 'self'`, `img-src 'self' data:`, `frame-ancestors 'none'`, no external
  origin — so even an injected script couldn't send a form's contents elsewhere; `nosniff`,
  `Referrer-Policy`, `Permissions-Policy`, HSTS (only when `PUBLIC_BASE_URL` is https). Built in
  T15: `apps/website/src/lib/security/security-headers.ts`, set per page by `src/proxy.ts`. **The GlitchTip
  tunnel (T16):** the browser posts its error reports to the website's own `/error-reports`, whose
  server forwards them to GlitchTip (`lib/error-tracking/error-tunnel.ts`) — so `connect-src` stays `'self'` even
  in a build with a browser DSN, unlike `apps/web`. The tunnel forwards only envelopes naming the
  build's own DSN (host, key and project), only to the GlitchTip the server's env names
  (`SENTRY_DSN`, else the browser's, with `?sentry_key=<public key>`), at most 256 KB read within
  10 s, 60 a minute per visitor and 300 a minute in all.
- **Uploads:** the application form posts to a **Route Handler** (not a Server Action, whose body
  limit would apply to every action): same-origin only, `Content-Length` checked before the body is
  read (5 MB + 64 KB), then forwarded to the ERP. The website stores nothing on disk. The ERP checks
  the file again by its content and stores it in a sensitive folder (Files follow their record); no
  CV is ever served by the website or reachable from the internet.
- **Abuse:** in-memory rate limits per client IP (`CF-Connecting-IP`, trusted only behind Cloudflare,
  as for the API; else the last `X-Forwarded-For` hop with `TRUST_PROXY=1`, else the socket's
  peer), per IP + email and in total; a honeypot field; a signed form token for the time
  check (`FORM_TOKEN_SECRET`, the website's own); optionally ALTCHA (self-hosted proof-of-work),
  switched by an ERP setting. One website process per school, like the API (a second replica would
  need a shared store).
- **The application form (built in T18):** the page `/<lang>/careers/<job>/apply` (a client form,
  `modules/careers/components/application-form.tsx`) and two JSON routes outside the language
  routing, `no-store`: `GET /careers/api/form-token?job=<publicId>` (HMAC-SHA-256 under
  `FORM_TOKEN_SECRET`, ≥ 32 characters — required in production, a random one per process in
  development; 30 per visitor per 10 minutes) and `POST /careers/api/jobs/<publicId>/apply`
  (`modules/careers/apply/apply.ts`). The route runs `modules/careers/apply/submission.ts`'s order: same origin (`Sec-Fetch-Site`,
  `Origin` against the request's `Host` or `PUBLIC_BASE_URL`; else 403) → `Content-Length` →
  the limiter's peek → an upload slot (released in a `finally`) → the body within 60 s and never 10 s
  without a byte → the honeypot (`hp_url`) and the token (a bot is "thanked", nothing sent; expired
  → a fresh token, counted per IP; a token is reusable until 2 h old, by design) → the shared
  `applicationSubmitSchema` and the CV's first bytes → the ERP, with a body **rebuilt** from the
  checked JSON and the CV only, named `cv.pdf` or `cv.docx` (the token, the honeypot, the
  submission id and the visitor's file name never leave the website). The form makes one submission
  id per submit (`Idempotency-Key`, G-26), kept while the answers don't change and locked with them
  while a send is on its way, and holds a submission until 3 s after its token arrived, so a quick person
  is never taken for a bot. Every failure answers JSON the form shows in place, the typed answers
  kept; `PRIVACY_NOTICE_CHANGED` brings the current notice past the cache (`erp().schoolFresh`) and,
  being the school's change, gives back every count (G-25).
  The confirmation is `/<lang>/careers/<job>/thanks`. Both pages are `noindex`.
- **Caching:** the website's server keeps the ERP's GET answers for **60 s** in Next's data cache
  (tagged `erp`, `erp:school`, `erp:jobs`, `erp:job:<publicId>`; the same for every visitor because
  none is per-person — the opposite of `apps/web`, where any request with a session is
  `no-store`); submissions are never cached. Through `unstable_cache`, not `fetch`'s own cache, which
  keys on the request's headers — `X-Applicant-Ip` would give every visitor their own entry; here the
  visitor whose request misses is the one the ERP counts. A job's 404 is cached too; jobs paging
  is clamped to the contract's range before it becomes a key. **No answer older than its limit:**
  Next's data cache keeps serving an entry while its refresh fails (an ERP outage), for ever, so
  every cached answer carries when the ERP gave it (`fetchedAt`), and one older than **10 minutes**
  (jobs, a job page) or **an hour** (the school profile) is `ERP_UNAVAILABLE` — "careers
  unavailable" rather than a job that closed during the outage. The school profile also has its own
  60 s memo in the process (`lib/erp/school-profile.ts`), because the proxy needs the default language
  on requests without one — scanners' included — and must not reach the ERP for each; through an
  outage it serves the last profile until an hour after the ERP last answered (not after the memo
  last looked) and waits 5 s between failed attempts. Pages stay dynamic (the
  CSP nonce) and **Cloudflare caches only static files**, as for the ERP — the logo included, at a
  versioned address. A job edited in the ERP shows within a minute. A Cloudflare page cache would
  need a hash-based CSP; not before traffic asks for it.
- **SEO** (it is public): indexable job pages with `JobPosting` JSON-LD, `hreflang` pairs, canonical
  addresses from `PUBLIC_BASE_URL` (so the move from `careers.` to `/careers` is a host change), a
  sitemap of open jobs, closed jobs `noindex`; dev and testing `noindex` everywhere
  (`WEBSITE_NOINDEX`) and behind basic auth.
- **The ERP client (built in T16):** `apps/website/src/lib/erp/erp.ts`, `server-only`, the one file
  that reads `ERP_INTERNAL_URL` and `ERP_SERVICE_KEY` or calls the ERP (a guard test fails on any
  other; `scripts/check-client-bundle.mjs` fails a build whose browser files name either, or contain
  the key — the build runs with a throwaway key and is checked for it, in the static files and the
  prerendered pages). It sends `X-Applicant-Ip` on every call a visitor causes — the visitor's IP is
  `CF-Connecting-IP` when `TRUST_CLOUDFLARE=true` (or `1`; set where Cloudflare proxies the site — any other
  non-empty value stops the website from starting), else the last
  `X-Forwarded-For` hop when `TRUST_PROXY=1` (every deployed environment: only Traefik reaches the
  website), else the socket's own peer, stamped by the server on every request (`lib/security/visitor-ip.ts`,
  `lib/security/socket-peer.ts`) — and none on its own reads (`/health/erp`). Every answer is validated with
  the shared contract through `readErpAnswer` (a wrong shape fails closed; an unknown key is
  dropped); reads time out after 8 s, a submission after **75 s** (the ERP's 60 s
  request limit plus room for its answer). Every submission carries its `Idempotency-Key`
  (G-26). Errors come back as `ErpError` with the contract's code (404 `JOB_NOT_FOUND` / `NOT_FOUND`,
  409, 400, 413, 429 and 503 `SERVICE_BUSY` with their seconds), or `ERP_UNAVAILABLE` for not
  configured, a timeout, a network failure, a bad answer (E53), the key refused or any other answer
  — logged and reported once with codes only (`onRequestError` skips an `ErpError`). A submission
  is retried once on `SERVICE_BUSY` (the body is held in memory within the cap for that; the same
  id, so it is stored once at most). Without `ERP_INTERNAL_URL` the website runs on
  placeholder school details (development only); `/health/erp` then answers 503.
- **The logo** is served at `/school-logo-<version>.png` (`lib/erp/school-logo.ts`): the bytes from
  `GET /school/logo`, only under the version the ERP says they are, `immutable`; a version the
  profile doesn't name is a 404 without asking the ERP.
- **Errors:** error tracking per `docs/ERROR_TRACKING.md` as for `apps/web` (server `@sentry/node`,
  browser `@sentry/browser`, the shared scrubber, no default integrations, its own DSN, the tunnel,
  off without a DSN); the ERP unreachable → a calm "careers unavailable" page, reported with codes
  only (T19). **Where the 503 comes from:** every page needs the school's profile, so the proxy asks
  its profile memo on every page read (GET, HEAD). The proxy is its own bundle, so its memo is not
  the pages': about one extra profile call to the ERP a minute per site, and for a moment around an
  outage's edge the two may disagree (a page let through then shows a neutral header and the error
  page, a 500) — accepted. Both memos are stale-while-revalidate: a profile that can be served (up to
  an hour after the ERP gave it) is returned at once and refreshed in the background, so no visitor
  waits on the ERP's 8 s timeout while one exists. With no profile to
  serve — a first start with the ERP down, or the last one past its hour — it answers **503**,
  `Retry-After: 60`, `noindex`, `no-store`, a whole document with a neutral header ("Careers", the
  shield; no school data it doesn't have) and its own no-script policy
  (`modules/careers/pages/status-document.ts`). Next can't give a rendered page a 503, so an outage
  a page meets after that check (a job list past its 10 minutes while the profile, good for an hour,
  still serves) shows the same words through `app/[locale]/error.tsx` — `ErpError` carries the digest
  `ERP_UNAVAILABLE` (no reason: that stays in the server's logs), which Next keeps for the browser — with a 500; the layout never fails
  on the profile (a neutral header instead). Route handlers answer their own 429 / 503 with the same
  documents (`tooManyTriesAnswer`, `careersUnavailableAnswer`). The privacy notice is
  `/<lang>/privacy`; every status page is `noindex`. `/health` (itself) and `/health/erp` (reaches the ERP, the answer held 10 s) for
  Coolify and the uptime monitor; neither goes through the language routing.
- **CI:** lint, typecheck and unit tests in the `checks` job (turbo runs the website's like every
  package's; `deps:check` cruises `apps/website/src`). The website's smoke specs (`apps/website/e2e`)
  run inside the existing smoke jobs — `scripts/smoke.sh` builds the standalone server and runs them
  after the ERP's specs, in the same project (`Smoke (desktop-en)`, `Smoke (phone-ar)` and their
  GlitchTip-down legs) — so the required check names don't change. Today (T15): the careers page in
  EN desktop and AR phone, no sideways scroll, no CSP violation, no console error, no cookie, no
  request to another origin. From T16: against the API's internal listener with a key generated
  per run (`03-erp.spec.ts`: `/health/erp`, the school's name from the ERP, the logo, the tunnel
  refusing other DSNs); from T17–T18 also a seeded open job
  (JSON-LD valid) and a real application through the form (`04-apply*.spec.ts`, with a
  `FORM_TOKEN_SECRET` per run). Any change outside docs (so `apps/website/**` too) runs the full suite.

## Per-school differences

Never in code. In order of preference:

| Kind of difference | Where it goes |
|---|---|
| Different rules (grading, fees, terms, discounts) | Settings table, per school |
| Feature on for some schools only | Feature flag / module toggle |
| Branding, labels, which fields show | Settings + theme (CSS variables) |
| A new module for one school | A normal module in the codebase, switched on by flag for that school |
| Truly unique code nobody else will want | `custom/<school-slug>` — rare, lead approves |

Rule of thumb: what the school sets once a year or less is a setting; what changes daily is data.

### Settings catalogue (starting list — confirm after the stakeholder meeting)

- **Identity:** name (EN/AR), logo, colours, contact details, letterhead, stamp/signature images,
  default language (each user can pick their own).
- **Academic structure:** curriculum type, stages and grades offered, year and term dates, number of
  terms, working days, holidays, class naming, max class size, periods per day and their times.
- **Grading and exams:** grading scale, pass marks, exam types and weights, total calculation,
  report card template, rounding, retakes.
- **Fees:** fee items, amounts per grade, instalment plans, discounts (siblings, staff children,
  merit), late penalties and grace days, blocking report cards when unpaid, currency, receipt
  numbering, tax, accepted payment methods, refund policy.
- **Attendance:** daily or per period, statuses, what counts as late, absence limits, parent alerts.
- **Admissions:** required documents, age cut-off rules, entrance test/interview, stages.
- **Communication:** which notifications go out, channels (SMS, WhatsApp, email, push), sender name,
  templates (EN/AR).
- **Users and permissions:** roles, what each role can see and do, who approves what.
- **Modules on/off:** transport, library, inventory, canteen, payroll, penalties, parent portal,
  online payments. (HR's employee records are always on, because academics depends on them.)

Fees and grading differ the most between schools.

## Code architecture: modular monolith

One app per school, organised by business area. Not microservices (each school would become 6–10
services to run), not full DDD (most of the system is well-understood CRUD).

### Module rules

1. A module talks to another **only through its exported service** (`index.ts`) or through
   **events**. Never import another module's repository. Reading other modules' tables is allowed;
   writing them is not (see Table ownership).
2. **Each module owns its tables.** Only the fees module writes fee tables.
3. **Side effects go through events** (`DomainEvents.publish`, core/events): fees publishes
   `fees.payment.recorded`, communication sends the SMS.
4. **Optional modules and features** (transport, library, payroll, penalties…) register themselves
   and are switched on by feature flag.
5. **No circular dependencies.** Dependencies point one way, down the module order below. If two
   modules need each other, the shared part moves lower.
6. **Full domain modelling only where the rules are heavy: `fees`, `exams`, and HR's payroll and
   penalties.** A `domain/` folder of pure functions (discounts, instalments, grade calculation,
   salary, insurance, tax, penalty rules), no Nest or Prisma inside, heavily unit tested.

### Module order

This is the order in code. The order modules are **built** in is `docs/ROADMAP.md`.

```
common            ← technical helpers (no business)
  ↑
core              ← auth, users, roles/permissions, settings, flags, audit, notifications, files,
  ↑                  school structure (stages)
hr                ← employees, departments, job titles, contracts, staff attendance, leave,
  ↑                  penalties, payroll
academics         ← years, terms, grades, classes, subjects, teacher assignments (→ hr employees)
  ↑
students          ← students, guardians, enrolment
  ↑
admissions · attendance · fees · exams · communication · transport · recruitment (being built:
  ↑                  job posts, applications, the website's internal API; calls hr's EmployeesService;
                     `.dependency-cruiser.cjs` and the lint keep core and hr off it)
accounting        ← the payroll tax rule and the payroll taxes of approved months (built); journal
                     entries from approved payroll and fee payments (Planned)
```

- **Stages** (KG, Primary, Preparatory) are a list in `core/` ("school structure"). HR uses them now
  and academics and students later, so they sit below all three. The "no stage" entry is the stage
  with `isNoStage` (set by the seed and its migration, never by an endpoint); code never matches a
  stage by name.
- **Settings ownership:** `core/settings` holds school-wide values (identity, hours, language). Each
  module owns its own rule settings (HR: lateness, payroll, penalty catalogue; accounting: the payroll
  tax rule). The one Settings screen shows a section per module.
- **Accounting** sits at the top. It listens to `hr.payroll.approved` (must-deliver, through the
  outbox; later `fees.payment.recorded`)
  and creates its own records — today each approved month's payroll taxes, idempotent per HR run,
  worked out with the tax-rule version in force at the approval (`accounting_tax_rule_versions`)
  and the insurance HR's approved lines snapshot, so a late calculation gives the same answer; its pure tax maths live in `packages/shared/src/rules/payroll-tax.ts`. It
  reads other modules only through their exported services. No module below depends on it
  (`.dependency-cruiser.cjs` enforces it). Plan: `docs/plans/2026-11-18-accounting-plan.md`.

- A module may depend only on modules **below** it, through their `index.ts`. Lower modules
  never know about higher ones: they emit events, and higher modules react.
- **The order is today's best guess, not a permanent law.** It lives in the `dependency-cruiser`
  config, and changing it is a reviewed PR. What never changes: **no cycles, front doors only,
  only the owner writes.**
- Keep dependencies thin:
  - reference other modules' records **by ID**
  - read data when only data is needed
  - use events when a lower module must trigger work in a higher one

### How modules talk to each other

Three ways, each for a different situation.

**1. Service call: "I need an answer now."** The caller imports the other module's exported service
through its `index.ts` and calls it. Synchronous, **downward only**.

```ts
// modules/hr/hr.module.ts
@Module({ providers: [EmployeesService, EmployeesRepository], exports: [EmployeesService] })
export class HrModule {}

// modules/academics/services/teacher-assignments.service.ts
import { EmployeesService } from '@/modules/hr';   // front door only

const employee = await this.employees.getActiveById(dto.employeeId);
```

Use it to get data with the owner's rules applied, or to ask the owner to change its own data.

**2. Event: "something happened; whoever cares can react."** The lower module announces it and
doesn't know who listens. This is how a lower module triggers work in a higher one.

**Every event, its publishers and listeners, and every transaction boundary: `docs/EVENTS.md`**
(kept in step with the code by `apps/api/src/common/events/events-doc.spec.ts`). The design (owner,
2026-11-18): `docs/plans/2026-11-18-events-outbox-plan.md`.

```ts
// hr — inside the deactivation's transaction
await this.events.publish(
  HrEvent.EMPLOYEE_DEACTIVATED,
  { employeeId, at: new Date().toISOString() },
  { mustDeliver: true },
);

// academics — a must-deliver listener, handled once per event
@OutboxListener({ event: HrEvent.EMPLOYEE_DEACTIVATED, name: 'academics.unassign-teacher' })
@Injectable()
export class UnassignOnDeactivation implements OutboxEventListener<typeof HrEvent.EMPLOYEE_DEACTIVATED> {
  async handle(e: EmployeeDeactivatedEvent) { await this.assignments.unassignAll(e.employeeId); }
}
```

- **One way to send an event: `DomainEvents.publish(name, payload, options)`** (`core/events`,
  global). Names and payloads come from one map in `packages/shared` (`DomainEventMap`): a wrong
  name or payload fails typecheck. Nobody uses NestJS's `EventEmitter2` or calls `.emit(` — a scan
  fails the build (`core/events/events-usage.spec.ts`).
- **Always after the commit.** Inside a transaction `publish` queues on `AfterCommit` (dropped on
  rollback); outside one it runs now; inside a plain `txHost.withTransaction` (no queue) it throws.
- Names: `<module>.<thing>.<past-tense>` (`hr.payroll.approved`, `core.settings.changed`).
- **Two kinds — rule: if losing it leaves data wrong or someone not told, it is must-deliver**
  (`MUST_DELIVER_EVENTS`; the wrong `options` fail typecheck):
  - **Fire-and-forget** (`@OnDomainEvent(name)` listeners): in memory, after the commit, each listener
    awaited in turn; a throw is logged and never fails the request; not retried. Cache refreshes,
    notices (`core.settings.changed`, `core.user.sessions_ended`, `hr.employee.hired` / `updated`).
  - **Must-deliver** (`@OutboxListener({ event, name })` listeners): the **outbox**. An
    `outbox_events` row and one `outbox_deliveries` row per listener are written **in the change's
    transaction**; delivered by a nudge started right after the commit (not awaited: the response
    never waits for an outbox listener; tests wait with `DomainEvents.idle()`) and by the
    `outbox.deliver` poll every 30 s (claims with `FOR UPDATE SKIP LOCKED`, creation order, due up
    to 1 s after the pass's start); retried after 10 s, 1 min, 5 min, 30 min, then every 2 h,
    counted from the claim; **dead after 10 failures** (`attempts` counts failures only; logged; an
    admin retries it with
    `POST /outbox/deliveries/:id/retry`, `core.outbox.manage`, audited). Delivered events are
    deleted after 30 days (`outbox.cleanup`); dead ones are kept. `hr.payroll.approved`,
    `hr.employee.deactivated`, and every notification event.
- **Listeners are idempotent.** An outbox listener's `handle` runs in the delivery's transaction,
  which first marks that (event, listener) delivered — a redelivery finds it marked and does
  nothing — so the listener's writes (through `txHost.tx`) and the mark commit together; a throw rolls
  both back. A listener never opens a `RequiresNew` (a second pooled connection while the delivery's
  is held). Fire-and-forget listeners must be safe to run twice on their own.

**3. Read: "I just need to show data."** A repository may read other modules' tables for lists,
display and reports. **Never for writes.**

| Situation | Use |
|---|---|
| Need an answer or rule check from a lower module | Service call |
| Change another module's data | Service call (the owner writes) |
| Something happened; others may react | Event |
| Lower module must trigger a higher one | Event |
| Show or report another module's data | Read in your repository |

### Transactions and the audit log

**Request-scoped transactions** (`apps/api/src/database/transactions.ts`, audit spec D3).
`nestjs-cls` keeps one context per request (with a request id: the incoming `x-request-id`, or a new
UUID) and `@nestjs-cls/transactional` with the Prisma adapter keeps the open transaction in it.

- A repository that must join its caller's transaction injects `TransactionHost<DbAdapter>` and
  uses `txHost.tx` (the transaction client inside one, the plain client outside). Its multi-row
  writes use `txHost.withTransaction(...)`, which joins an open transaction or opens one.
  Repositories still on `DatabaseService` keep working but always run outside any transaction —
  move a repository over when its writes must be audited (#105 moved stages, the HR lists and the
  penalty catalogue; T28 refresh tokens and employees; T29 penalties, lateness and payroll — every
  write endpoint is now `@Audited`, or `@NotAudited` with a real reason).
- Never pass options to a nested `withTransaction`; only the request transaction sets them.
- **After-commit work** (events): `AfterCommit.run(fn)` queues `fn` until the open transaction
  commits (dropped on rollback), or runs it at once when none is open. Inside a transaction opened
  without a queue (a plain `txHost.withTransaction` outside a request) it **throws**
  (`AfterCommitWithoutQueueError`): open it with `afterCommit.inTransaction` instead.
  `AfterCommit.onRollback(fn)` is the opposite: work for a rollback (a file written for the change
  is deleted again — the logo, an employee's photo).
- **One pooled connection at a time.** Nothing may hold a connection while it waits for another: an
  `@Audited` handler holds the request transaction's for the whole request, so under it no
  `Propagation.RequiresNew` and no write on the plain client (#109's starvation).
  `src/database/connections.spec.ts` lists every `RequiresNew` and plain-client write with why it is
  safe; a new one fails until it is justified there. `POST /auth/login` and `POST /account/password`
  are `@NotAudited` for this reason and record their own entries in one `afterCommit.inTransaction`.

**The audit log** (`core/audit`, §9). One append-only table, `audit_entries`, written by every
module through core's exported `AuditService` — never through its repository.

- `audit.record({ action, entity: { type, id, label }, before?, after?, changes? })` writes **in the
  current transaction** and throws outside one (D2): the entry commits or rolls back with the change.
- **`label` keeps both names** when the record has them: `label: { en: nameEn, ar: nameAr }` (stages,
  departments, job titles, penalty groups, violations, penalty actions, roles, employees). It is stored as
  `entity_label` (English, or the only name) + `entity_label_ar` (Arabic, null when the same), and the
  API returns `entityLabel: { en, ar }`; the timeline shows the screen's language. A plain string (a
  user's name or email, a payroll month) reads the same in both. Entries written before
  `entity_label_ar` existed have it null. They are never backfilled — the table is append-only, and
  the record's *current* Arabic name may postdate the entry (a rename since), which would rewrite
  history. Instead `readLabel` (`audit.pure.ts`) reads the Arabic name at read time from the entry's
  own snapshot: those entries are list and catalogue edits whose one change holds the whole item, so
  its `nameAr` is the name as it was then (used only when its `nameEn` is the stored label). Anything
  else reads as its one label in both languages. Search (`q`) matches either stored name (so not
  those older entries' Arabic names), or a record the owning module matches by a field the entry
  doesn't store (below).
- **Related records and search** (`AuditRecordAccess`, where HR also says who may see what): a
  module registers, at start-up, a parent's related records — `registerRelated(employee, penalty,
  id → the employee's penalty ids)`, so a History (`GET /audit/records/…`, its `/fields` and
  `/audit/actors?entityType&entityId`) lists the record's entries and its related records', each
  still filtered by the viewer's scope — and search resolvers — `registerSearch(type, q → ids)`:
  HR matches an employee by code and a penalty by its employee's code, so Activity's "name or code"
  search (and its day totals) finds them. Both are read live from the owning module's tables at
  query time: entries never store the code or the link, so nothing is duplicated, renamed codes
  can't go stale and older entries are found too (the log is never rewritten). Core never imports
  HR: HR calls core's registry.
- Who (id + name snapshot), IP, user agent and request id come from the request (D4). `actor` is
  passed only where the request has no user yet (a successful sign-in) or none applies (`null`).
- **A service records in its own write's transaction** even when called outside a request (the
  seed): it wraps the write in `AfterCommit.inTransaction(...)`, which joins the request's
  transaction or opens one. An employee entry written by the seed has no actor ("System").
- **A failed sign-in** (spec 5, `AuthService`) is recorded in a transaction of its own
  (`Propagation.RequiresNew`), since the request's rolls back with the 401. Its record is the typed
  email (normalised) as id and label, never a user id — the same entry whether or not the email
  belongs to an account — with no actor and no password.
- **Employee entries** store the record as `employeeAuditSnapshot` (`hr/employees`) builds it: dates
  as `YYYY-MM-DD`, money in piastres, and the stage, department, job title and direct manager by
  their two names under their id fields (`departmentId: { nameEn, nameAr }`), so the timeline reads
  "Department: Science → Maths" and a later rename never rewrites the entry. Salary-type values are
  stored and hidden at read time (`hideSalaryValues`, P4).
- Only changed fields are stored, each `{ field, before, after }`; secrets (password hashes,
  tokens, anything matching the deny list in `audit.pure.ts`) are dropped at any depth; money stays
  in piastres; `id` / `createdAt` / `updatedAt` are ignored (D7). Equal before and after write
  nothing.
- Append-only in the database: a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` (D8). Tests can't
  clean the table up — they read entries after a mark (`test/helpers/history.ts`).
- `actor_id` is not a foreign key, so deleting a user never touches the log (edge case 4).
- Actions are typed keys in `packages/shared/src/audit.ts` (`AUDIT_ACTIONS`: module, entity type,
  kind); their EN / AR sentences and field labels are in `locales/<lang>/audit.json` (D5). Entries
  store keys and values, never sentences.
- **Every write endpoint declares its audit** (D6): `@Audited('<action>')` or
  `@NotAudited('<reason>')`. `src/core/audit/audit-declarations.spec.ts` scans every controller and
  fails when a POST / PATCH / PUT / DELETE handler has neither.
- `@Audited` handlers run — validation included — in one transaction opened by the global
  `AuditedInterceptor`. If the handler succeeds without having called `record()` for that action,
  the request fails with `AUDIT_NOT_RECORDED` (500) and everything rolls back (D6b). A handler that
  throws keeps its own error and its entries roll back with it. A save with nothing changed still
  calls `record()` (with no changes): nothing is written, the check passes.
- Read API (`@Permission('core.audit.view')`): `GET /audit` (page, limit ≤ 100, actorId, module,
  action — one or several, comma-separated — from inclusive / to exclusive as ISO instants, q on the
  record label) and `GET /audit/records/:entityType/:entityId` (page, limit, actorId, field), newest
  first, server-paged; plus `GET /audit/summary?from&to` (entries, people, money entries, failed
  sign-ins — Activity's "today at a glance"), `GET /audit/day-totals?<the GET /audit filters>&periods=
  <from>/<to>,…` (≤ 31 periods → one count each, in order: Activity's day headers count the whole
  school day for the filters, not the page), `GET /audit/actors[?entityType&entityId]` (the
  person pickers) and `GET /audit/records/:entityType/:entityId/fields` (the History field filter).
  "Money" entries are payroll actions or changes to `AUDIT_MONEY_FIELDS` (`packages/shared`).
- **Settings history** (D9) lives in the audit log. The screens (T30): Administration → **Activity**
  (`modules/activity`), each employee's **History** tab and each payroll run's **History** tab
  (`/payroll/<id>/history`: every `hr.payroll.*` entry is filed against the run — create,
  recalculate, adjustments, approve, returned by Accounting, transferred), built on `core/audit` in
  the web app. The run page is a `(run)` layout (header, notices, tabs; the whole run read once and
  shared with the tabs through `useRunState`) over its Employees and History tabs, like the employee
  profile; the Employees tab reads the run again only when the URL filters its lines;
  Settings has no history section of its own — "View change history" opens Activity with
  `module=settings` (the settings actions of both modules). `GET /settings/history` was removed.
  The old `setting_changes` rows were copied by the T27 migration (same id, value, person, time).
  **History is written in the change's own transaction** — never after it, so a crash between the
  two can't lose it. School, HR and accounting settings: `SettingsService.setValues` writes the keys
  and their entry together. Lists and catalogue (stages, departments, job titles, penalty groups, penalty actions,
  violations): the owning service wraps its write in `AfterCommit.inTransaction` and calls core's
  exported `SettingsHistory.record({ scope, key, oldValue, newValue, changedById })` inside it — the
  entry keeps the old history shape (the history key as the field, whole snapshots as before /
  after, both names as the label), and a failing entry rolls the change back. Their repositories
  use `txHost.tx` so they join that transaction. `settings.changed` still fires, after the commit,
  for real changes only; nothing records history from it. Fire-and-forget, not the outbox: the
  history row is core's own table written in the same transaction, and no other module needs the
  event to arrive.
- **Dates** on the audit screens are read in the school's time zone (`SCHOOL_TIME_ZONE`, Cairo, in
  `core/audit/lib/time.ts`): day headers, times and the date filter's day edges. Calendars start the
  week on Sunday in both languages (the school's working week, `WEEK_STARTS_ON`).
- **Change lines** (`changeRows`, `core/audit/lib/entry-text.ts`): a list item edited in place
  (`{ nameEn, nameAr, isActive, sortOrder }` before and after, same id) shows one line per changed
  part — "Violation · Name (Arabic)" — never "Strike → Strike"; a different item picked stays one line.
  Any other object value is split into one line per part that changed, never shown as JSON: a payroll
  run's `totals` as plain figures, "Net", "Employees" (`AUDIT_TOTAL_PARTS` in shared: order, money or
  count; labels under `audit.totals.*`) — display only, the entry keeps every part: creating a run
  shows Net and Employees, approving it Status then Net, a recalculation only the figures that
  changed ("No change in totals" when none did); "Need review" never shows (`TOTALS_SHOWN`), a role's `permissions` as "Permissions · View payroll: Everyone → Their
  stage". A `totals` the viewer may not see (R7) stays one "changed" line.
  A month record (payroll run, its taxes, a lateness month — labelled `2026-11`) reads in the
  sentence as the app prints a month, "November 2026" / "نوفمبر 2026" (`recordLabel`), on one line.
- **Filters** on both audit screens: a side panel on wide screens (first in the page's tab order,
  drawn in the second column), else one Filters button opening `AuditFiltersSheet` — from the
  bottom on a phone, from the inline-end edge on a tablet.

### Permissions

Who may call each endpoint (`core/permissions`, spec `docs/specs/2026-11-17-roles-permissions.md`,
P1). Mirrors the audit log: typed keys in `packages/shared`, a declaration on every handler, a CI
scan and a run-time check.

- **Keys** are typed in `packages/shared/src/permissions.ts` (`PERMISSIONS`), `<module>.<area>.<action>`
  (`hr.payroll.approve`), grouped by module. Each has an EN / AR label and description in
  `locales/<lang>/permissions.json` (`keys.<key>.label` / `.description`); the shared tests fail on a
  key without both, or a label without a key. A typo in a key fails typecheck.
- **Every handler declares who may use it**, one of:
  - `@Permission('key', ...)` — the user must hold **all** the keys;
  - `@SignedIn()` — any signed-in user, for what every account needs (`/auth/me`, opening
    an uploaded file);
  - `@Public()` — no access JWT required for sign-in, refresh, logout, the sign-in page's school name and logo, and
    `/health` (§2).
  A class-level declaration covers the handlers that declare nothing themselves.
- **The global `PermissionGuard`** (`APP_GUARD`, registered in `app.module.ts` right after
  `JwtAuthGuard`, so 401 always comes before 403) is **closed by default**: no declaration, or more
  than one, → 403. `src/core/permissions/permission-declarations.spec.ts` scans every controller
  (with `common/testing/controller-scan.ts`, shared with the audit scan) and fails CI on the same
  handlers.
- **What a user holds** comes from one place, `PermissionsService.permissionsFor(user)` in
  `core/permissions`; the guard and `/auth/me` only call it. See Roles as data below.

### Roles as data

Roles are rows, not code (spec P2, R2 / R5 / R8 / R9). A school changes them through the Roles API
(screens in P3); nothing in the code names a school's roles.

- **Tables** (owned by `core/roles`): `roles` (key, name EN / AR, `built_in`, `sort_order`),
  `role_permissions` (role, permission key, scope) and `user_roles`. The permission key is text,
  not an enum: a key removed from the code stays stored, and is ignored and logged when read
  (edge case 8).
- **Starting roles** are `BUILT_IN_ROLES` in `packages/shared/src/roles.ts` (the spec's table, GUESS):
  System admin, HR manager, HR officer, Accountant, Principal, Stage head, Direct manager. The P2
  migration copied them into the tables once and gave every HR admin **System admin + HR manager**;
  from then on they are data. Built-in roles can be edited (names, permissions) and, once nobody
  holds them, deleted like a custom role — except the System admin (owner, 2026-11-19). A migration
  that grants a new key to starting roles must `JOIN "roles"` on the key (never assume the role
  exists), so it skips a deleted one; `test/deleted-starting-roles-migration.e2e-spec.ts` replays
  every migration after the roles one with the starting roles deleted.
  The **System admin always holds every key** with scope `all`, whatever its rows say — a key added
  later reaches it without a migration, and its permission list can't be edited (no lock-out).
- **Union and scopes.** A user's permissions are the union of their roles' (edge case 2). Each grant
  has a **scope**: `all`, `own_stage` (the user's linked employee's stages — main and "also
  teaches in", owner 2026-11-21), `own_team` (employees
  whose direct manager is the user's linked employee), `self`. Per key the widest scope wins, in
  that order (`widerScope` in shared; `own_stage` counts as wider than `own_team`).
- **Per request.** `PermissionsService` reads the user's roles once per request and caches them in
  the request context (CLS), so a change to a role or to a user's roles applies from the next
  request, with no new sign-in (edge case 7).
- **`scopeFor(user, key)`** (same service, exported from `core/permissions`) returns
  `{ scope, employeeId, stageId, stageIds }` — the widest scope the user holds `key` with, plus
  their linked employee, its main stage and all its stages (`employee_stages`) — or `null` when they don't hold it. The module that owns the data applies
  it in its repository query; a scoped user with no linked employee matches no rows. Core only
  answers the question.
- **Scopes in HR (P4).** `modules/hr/access`: `employee-scope.pure.ts` turns a `UserScope` into
  rows (`own_stage` → the employee's main or other stage in the user's stages, `own_team` →
  `managerId`, `self` → `id`, not held or unlinked → none) as a Prisma filter (`employeeWhere`) or a
  check (`inScope`). **Penalties go by the penalty's own stage** (`penaltyWhere` / `penaltyInScope`,
  §4 two steps): a stage head sees and acts on the penalties recorded in their stages, not those of
  an employee's other stage; the notification resolver for penalties asks the same; `HrAccessService` reads the
  request's user from the request context (outside a request — seed, listeners — everything is
  covered). HR services pass the filter to their repositories on every row-scoped read and check
  the action's own key on writes keyed by an employee; outside → 404 (edge case 3). On those writes
  the scope check runs **before** the other checks (`EmployeesService.assertScopeFirst`), so a scoped
  user never gets a 400 / 409 that tells them an employee outside their scope exists; an edit also
  can't point at a manager the user can't see or move the employee out of the editor's scope.
  School-wide work (calculating payroll, the month lock) is never scoped.
- **Salary (R7, P4).** Without `hr.employees.view_salary` covering the employee, HR leaves the
  salary-type fields out (`EMPLOYEE_SALARY_FIELDS`, `PAYROLL_LINE_MONEY_FIELDS`, adjustment amounts)
  and sets `salaryVisible: false` (shared `SalaryVisibility`); the fields are optional in the shared
  types, so the web app must handle their absence (`Money` draws `—` for `undefined`). Run totals:
  see `PayrollRunSummary` in shared. The audit log hides salary-type values (`AUDIT_SALARY_FIELDS`,
  `hidden: true`) unless the viewer holds the key at scope `all`.
- **Audit entries about scoped records.** Core can't know HR's scopes, so `core/audit` exposes
  `AuditRecordAccess`: HR registers, per entity type, which ids the viewer may see (employees and
  penalties by scope; lateness months and payroll runs, whose entries carry several employees'
  figures, only at scope `all`). Activity, its day totals, the people picker and "Today at a glance"
  leave the rest out, and a record's History answers 404. A payroll run's `totals` stay visible to
  an `hr.payroll.view` holder at scope `all`, as on the Payroll screen.
- **Linked employee.** `users.employee_id` (unique, core-owned) is the link (R9). HR's older
  `employees.user_id` was copied into it by the migration and was dropped in P4. On screen it is the
  user's **employee record** ("Who is this person in HR?"). HR's `Employee` carries
  `signInAccount` (`{ id, name }` or null) for the profile's "Signs in as" line, read through core's
  exported `UsersService.accountOfEmployee` — HR never reads the users table itself.
- **The `users.role` enum column is gone** (P3 migration `users_drop_role_add_sign_in`): access
  comes only from `user_roles`, the access token carries only the user's id, the user chip shows the
  names of their roles and every signed-in user's home is the dashboard (`homeFor(locale)`). Without
  `hr.dashboard.view` the dashboard route renders a welcome instead (`WelcomeView`: the user's name and
  a link per screen they may open, from `SIDEBAR_SCREENS` + `canOpenScreen`, then My account).
- **Logout**. `POST /auth/logout` accepts the refresh cookie or a refresh bearer without an access JWT.
  It revokes the session family and records its owner as the sign-out actor in one transaction.
  Missing, invalid, expired or already revoked tokens only clear cookies.
- **Forced password change** (R9, P3). A temporary password (set on Add user or by "Set temporary
  password") sets `users.must_change_password`. `AuthUser.mustChangePassword` comes with the user on
  every request (and in the sign-in response and `/auth/me`). While it is set, the global
  `PermissionGuard` answers **403 `PASSWORD_CHANGE_REQUIRED`** to protected routes except those
  marked `@AllowedBeforePasswordChange()` — `GET /auth/me` and
  `POST /account/password` (a CI scan pins that list). On that call the current password is not
  asked for (the sign-in just proved the temporary one), but the new one must differ from it
  (`SAME_PASSWORD`). The web app sends such a user to `/<locale>/set-password` right after sign-in,
  and the dashboard layout redirects there from any screen, keeping `?next=` to land on afterwards.
- **Sign-in facts.** `users.last_sign_in_at` is written on each successful sign-in and
  `users.password_changed_at` whenever a password is set or changed; the Users list and My account
  show them.
- **Row-level permissions.** Only the permissions about particular employees
  (`ROW_SCOPED_PERMISSIONS` in shared: employees, salaries, penalties, lateness, payroll view) take a
  scope other than `all`; the Roles API refuses the rest (`INVALID_SCOPE`) and the role page shows
  "Whole school" for them.
- **Users API** (`core/users`, `core.users.view` / `core.users.manage`): list (paged, search on name
  or email, status), get, create (temporary password, roles, linked employee), edit, deactivate /
  reactivate, set a temporary password; `POST /account/password` (`@SignedIn`) changes your own.
  P3 added `?roleId=` (the role filter, a role's holders), `GET /users/employee-options`
  (`core.users.manage`: the linked-employee picker, searched on the server, with the account each
  employee already has) and `GET /account` (`@SignedIn`: My account).
  Deactivating or setting a temporary password emits `core.user.sessions_ended` after the commit;
  `core/auth` revokes the user's refresh tokens. The access token is refused at once anyway, since
  every request re-reads the user (edge case 6).
- **Roles API** (`core/roles`, `core.roles.view` / `core.roles.manage`): list (paged), get, create a
  custom role (generated key `custom_<hex>`), edit names and permissions (the set is replaced),
  delete a custom role nobody holds.
- **Last System admin** (R8, edge case 5): removing the role from, or deactivating, the last active
  System admin is refused (`LAST_SYSTEM_ADMIN`, 409). The check locks the System admin role row for
  the rest of the transaction, so two such changes at once can't both pass.
- **The access ceiling** (security review H1/H2, owner 2026-11-23). What a non-System-admin may give
  is what they hold: `PermissionsService.heldGrants` (every grant of every role, not only the widest)
  checked by `grantWithinCeiling` / `firstGrantOverCeiling` (shared, `rules/grant-ceiling.ts`). Scopes
  form a partial order — `all` covers everything; `own_stage` covers itself and `self`; `own_team`
  covers itself and `self`; `self` only itself; stage and team don't cover each other. Users: the
  System admin role, or any action on a System admin's account → 403 `SYSTEM_ADMIN_ONLY`; a role
  given or taken away, or an account managed, beyond the ceiling → 403 `GRANT_EXCEEDS_OWN`; one's own
  `roleIds` or `employeeId` (anyone, a System admin too) → 403 `OWN_ACCESS_CHANGE`. Roles: a grant
  beyond the ceiling → `GRANT_EXCEEDS_OWN`; editing a role one holds → `ROLE_HELD_BY_YOU`; one a
  System admin holds (or the System admin role) → `ROLE_HELD_BY_SYSTEM_ADMIN`; the ceiling covers the
  role's current grants and its new ones (removing one beyond theirs is refused too) and deleting it.
  Unlocking a sign-in is under the same ceiling as deactivating. **Employee links** (H-1): only a
  System admin sets or changes `employeeId`, on create or update (`EMPLOYEE_LINK_ADMIN_ONLY`) — the
  stage, team and self scopes are anchored to the linked employee, so a link is access; checking the
  employee against every scoped grant would be finer but needs HR's scope rules in core, so the simple
  rule was picked. A System admin may change their own link (they reach everyone already), never their
  own roles. **Races** (L-6, L1): every check on a user first locks their `users` row (`lockUser`) and
  then, `FOR SHARE`, the rows of the roles they hold and the roles about to be given (`lockTarget` /
  `lockForGiving`) — before any grant is read for the ceiling; `setRolesOf` takes the same locks. A
  role edit or delete locks the role's row (`lockRole`) before its held-by checks. The exclusive
  locks are `FOR NO KEY UPDATE` (third review L3): they still conflict with `FOR SHARE`, but not with
  the key-share lock a foreign-key insert takes, so signing in (a refresh token for that user) or
  giving that role to someone else isn't held up. **Takeover** (third review M1): the ceiling compares
  scope labels, not reach (the Primary head's `own_stage` is not the Prep head's), so a
  non-System-admin can't set a temporary password, change the email or unlock any account linked to
  an employee (`LINKED_ACCOUNT_ADMIN_ONLY`). **Pay needs a link** (M2): a non-System-admin can't give
  an unlinked account a role that `actsOnPay` (shared `PAY_AND_PENALTY_KEYS`: payroll adjust /
  approve, lateness edit, penalties review / approve / cancel, employees edit;
  `UNLINKED_PAY_ROLE`), nor add such a permission to a role an unlinked account holds; and HR
  refuses an unlinked non-admin's payroll adjustment or approval, pay-field edit, lateness change and
  penalty review / approval / rejection / cancellation (`HrAccessService.assertLinkedForPay`,
  `ACCOUNT_NOT_LINKED`). The release check `apps/api/prisma/checks/unlinked-pay-accounts.ts`
  (`docs/demo/DRY_RUN.md` 2b) lists the accounts to link. The actor's own role rows are locked
  `FOR SHARE` before their ceiling is read (users first, then roles). Deactivating, a temporary
  password and a password change all revoke the refresh tokens inside their own transaction
  (`SessionRevocation`, one registered revoker). The user snapshot in the log names the linked employee
  (`employeeId: { id, nameEn, nameAr }`, the names with the code), so a link change reads before →
  after. The web greys these out from the session (`giveCeiling`: keys only — the API also
  checks scopes).
- Every user and role write is `@Audited` (`core.user.*`, `core.role.*`); passwords are never in the
  log (the entry says only that one was set or changed).
- Area order inside core: `audit` ← `permissions` ← `roles` ← `users` ← `auth`, and `audit` ← `settings` ← `sign-in-limit` ← `users`, `auth`; `jobs` depends on no other area (a job lives in its own area and only uses `@ScheduledJob`); `audit`, `permissions`, `settings` ← `notifications` (no other area imports it — `.dependency-cruiser.cjs`). `core/audit` reads
  an actor's name from `users` itself, so it depends on no other core area.
- **Screens (P3, option A of `design/mockups/access.html`)** — `apps/web/src/modules/access`:
  Administration → **Users** (`core.users.view`; table with search, role and status filters, 10 per
  page, ⋯ Edit / Set temporary password / Deactivate / Reactivate), **Add user** and a user's page
  as full pages (searchable role checklist with the last System admin's role locked and the reason,
  searchable linked-employee picker, Status and Password cards, sticky Save bar disabled until a
  change; read-only without `core.users.manage`), **Roles** (`core.roles.view`; kind, permission
  count, holders; Duplicate, Delete for a custom role nobody holds) and a role's page (names EN/AR,
  permissions grouped by module with a switch and an inline scope, who holds it; the System admin
  read-only). **My account** (`/account`, every user, opened from the user chip): name, email,
  roles, linked employee, sign-in facts and Change password. The forced **Set a new password** page
  is `core/auth` (`/set-password`).
- **The web app** gets the keys with the session: `GET /auth/me` returns `SessionUser`
  (`AuthUser` + `permissions` + `roles`). The dashboard layout reads it on the server and passes it to
  `SessionProvider`; `can(user, key)`, `useCan()` and `<Can permission="…">` in
  `apps/web/src/core/auth` hide menu items and action buttons. **`can()` is only the view** — the
  guard is the protection, and a hidden button's endpoint still refuses the call. **Who may open
  each page is one list, `SCREENS` in `packages/shared/src/screens.ts`** (route → the options that
  open it; Settings opens for anyone who may view one of `SETTINGS_SECTION_ACCESS`'s sections). Every
  page under `(dashboard)` calls `await requireScreen('<id>')` (server; any one of the options opens
  it), the sidebar (`nav-items.ts`), the dashboard's Settings quick link and the Settings section
  list read the same entries, and `e2e/24-role-access.spec.ts` signs in as each built-in role and
  checks the whole matrix. `screen-guards.test.ts` fails on a page without the guard. A page the
  viewer can't open renders the shell's not-found screen (`(dashboard)/not-found.tsx`) — the same
  screen as a record outside their scope, so it never tells whether something exists (P4). A new
  page or Settings section: add it to `SCREENS` / `SETTINGS_SECTION_ACCESS` first. Tabs, sections,
  card fields, quick links and dashboard tiles are gated the same way, and their skeletons follow.

### Sign-in limits

Wrong-password counting per account (`core/sign-in-limit`, owner 2026-11-18, §2). **Per account**
— the rate limits on sign-in (per email + IP, and a high per-IP ceiling; Security → Rate limits) sit on top of it.

- **Rule.** `security.login.maxAttempts` wrong passwords within `security.login.windowMinutes` lock
  that account's sign-in for `security.login.lockMinutes` — core settings, defaults 5 / 15 / 15
  (`SETTING_DEFAULTS`, each read as at least 1; no screen yet).
- **Table** `login_attempts` (email PK, `failed_count`, `window_started_at`, `locked_until`; index on
  `window_started_at`), keyed by the **lower-cased email typed**. An email nobody has gets a row too,
  so the answer never says whether an account exists. No foreign key to `users`.
- **One atomic write per wrong password**: `INSERT … ON CONFLICT (email) DO UPDATE` — a window that
  started more than `windowMinutes` ago, or whose lock has ended, starts over at 1; the attempt
  whose count reaches the limit sets `locked_until` (so concurrent attempts are all counted and lock
  once). Timestamps go in as UTC `timestamp(3)` literals, never depending on the connection's time
  zone. That write uses the plain client, outside the request's transaction, so a wrong current
  password on the `@Audited` `POST /account/password` stays counted when the request rolls back;
  the repository's other calls join the caller's transaction (`txHost.tx`).
- **While locked**, `POST /auth/login` and `POST /account/password` (both the forced new-password
  path and My account) answer **429 `TOO_MANY_ATTEMPTS`** before any password is checked, with
  `params: { count: <minutes left, rounded up> }` in the envelope. A correct sign-in deletes the row;
  so does a verified current password on a password change. Sign-in never deletes stale rows — the
  nightly `login-attempts.cleanup` job does (below).
- **Coded errors with values.** `CodedException.withParams(status, code, params)` carries `params`
  to the envelope; the filter's `translateError(code, lang, params)` fills `{name}` slots and picks a
  plural form by `params.count` (`Intl.PluralRules`), so `errors.json` may hold a six-form plural
  message like the web app's. The web's `apiErrorText` passes `params` to `t()` the same way.
- **Audit.** The attempt that locks records `core.auth.locked_out` — keyed by the email typed, like
  T28's `core.auth.sign_in_failed`, so the entry is the same whether an account has that email; no
  actor on sign-in — in **its own transaction** (`Propagation.RequiresNew`), so it stays though the
  request fails; a failure to record is logged, never turned into a 500. Every sign-in attempt that
  fails is also a `core.auth.sign_in_failed` — wrong ones and those refused while locked (429).
- **No request transaction around a sign-in.** `POST /auth/login` is `@NotAudited` (with the reason):
  `AuthService.login` writes `core.auth.sign_in` in one transaction with the session it issues
  (`afterCommit.inTransaction`), and the failure path's entries and count in their own. An
  `@Audited` login held a pooled connection for the request while those writes waited for another;
  with as many concurrent wrong passwords as the pool has connections (5 on CI's 2 vCPUs) every
  request starved: they failed waiting for a connection (Prisma pool / transaction timeouts, which the
  filter answers as a 4xx) — the e2e "concurrent wrong passwords" case (12 at once) guards it.
  `POST /account/password` stays `@Audited`, so a wrong current password still needs a
  second connection while its request holds one — acceptable for one person's own password, but
  the same reason applies if it ever sees bulk traffic.
- **Unlock.** `POST /users/:id/unlock-sign-in` (`core.users.manage`, `@Audited('core.user.unlock_sign_in')`,
  change `lockedUntil` → `null`; nothing written when it wasn't locked). `UserAccount.lockedUntil` is
  set while a lock holds; the Users list shows "Sign-in locked" and ⋯ → Unlock sign-in, the user's
  page a notice with the button.

### Scheduled jobs

Work on a clock — backups, reminders, reports (`core/jobs`, `@nestjs/schedule` + `cron`).

- **A job** is a provider in its own module, marked `@ScheduledJob({ name, cron })` and implementing
  `JobHandler.run()`. `name` is `<area>.<what>`, unique (a duplicate fails at boot); `cron` is read on
  the **school's clock**, `SCHOOL_TIME_ZONE` (`Africa/Cairo`, `packages/shared`; a time-zone setting
  can replace it later). `JobRunner` finds every marked provider at boot (`DiscoveryService`);
  `JobScheduler` puts each on its clock through `@nestjs/schedule`'s `SchedulerRegistry`
  (`waitForCompletion`, so a slow run isn't overlapped in one container).
- **Single run across containers.** Every run first takes a Postgres advisory lock keyed by the job
  name — `pg_try_advisory_xact_lock(hashtextextended('job:<name>', 0))`, the transaction-scoped form
  of `pg_try_advisory_lock`, held by a transaction open for the run (up to 60 minutes). It is released
  when the transaction ends, also if the process dies, and can't be left behind on a pooled
  connection. A container that doesn't get the lock skips the run (`skipped`, nothing recorded).
  A job that is safe to run in two containers at once declares `lock: false` and runs without it —
  the outbox's jobs, which claim rows with `FOR UPDATE SKIP LOCKED`; the lock's transaction would
  otherwise hold a pooled connection for the whole run while the job's work needs another.
- **`job_runs`** (job name, `started_at`, `finished_at`, `status` `success` | `failed`, `error` text, `summary`):
  one row per run that took the lock. A failing job is logged and recorded with its error (stack, cut
  to 4,000 characters); a failure to take the lock or to record is logged too. A job never throws
  into the API. A run whose `run()` returns `'idle'` (nothing to do — a frequent poll) is not
  recorded. A run may report what it did: `run()` returns `{ summary }`, or throws a
  `JobRunFailedError(message, summary)` when part of it failed, and the line is kept in `summary`
  (counts and ids, never a value the job saw). `jobFailureText(e)` gives an item's failure for the
  error text without its message (the error's kind, code and stack frames).
- **Tests.** Jobs are on their clocks only when `jobs.enabled` (env `JOBS_ENABLED`, default on, **off
  under `NODE_ENV=test`**), so unit and e2e tests never run one by itself. A test runs one by name:
  `app.get(JobRunner).run('<name>')` → `'success' | 'failed' | 'skipped' | 'idle'`.
- **Jobs today:** `login-attempts.cleanup` (`core/sign-in-limit`), nightly at 03:00 school time:
  deletes `login_attempts` rows whose window and lock both ended more than a day ago.
  `outbox.deliver` (`core/events`, every 30 s, `lock: false`): delivers due outbox deliveries.
  `outbox.cleanup` (`core/events`, 03:30, `lock: false`): deletes delivered events older than 30 days.
  `core.notifications.purge` (`core/notifications`, 02:30): deletes expired notifications (below).
  `hr.reminders.daily` (`modules/hr/reminders`, 07:00): HR's reminders — contracts and probation
  ending soon, lateness not entered, payroll not prepared / still a draft, and the renewal season
  (decisions due, the non-renewal window opening and closing) (Notifications → HR's reminders).
  `recruitment.jobs.close_due` (`modules/recruitment/jobs`, 00:05): closes every Open job whose
  deadline was yesterday or earlier (a missed night catches up), closed at the end of its deadline
  day (23:59:59.999 Cairo), one `recruitment.job.close` entry by the System and
  `recruitment.job.closed_at_deadline` to the job's managers — one transaction per job, so one
  failure leaves the others closed and the run `failed`; re-checked under the job's row lock, so a
  second run closes nothing twice.
  `recruitment.applications.purge` (`modules/recruitment/applications`, 03:15): the retention rule
  (§12). First retries the CV files left marked (`cv_pending_delete`); then purges every Rejected or
  Withdrawn application whose latest decision day + N months (`recruitment.retention.months`, month
  ends clamped) is today or earlier — one transaction each, re-checked under its row lock
  (`ApplicationsRepository.purge`, Delete now's own; one `recruitment.application.purge` entry by
  the System), its CV file deleted after the commit (a failure leaves it marked for the next night);
  then sweeps `recruitment-cvs` for files no application points at, older than 24 hours — with a
  safety valve: when no row points at any stored file, or the sweep would delete more than 50 files
  or 10% of the folder (at least 1 allowed), it deletes nothing and the run fails with the counts. Its
  `summary` counts each; any failure makes the run `failed`, naming the ids first.
- **Summer time skips or repeats a clock time.** In Egypt the clocks jump from 00:00 to 01:00 on the
  last Friday of April, so a job set between 00:00 and 00:59 (`recruitment.jobs.close_due` at 00:05)
  may not run that night; and 23:00–23:59 happens twice on the last Thursday of October. A job on
  such a clock must catch up on its next run (due = yesterday **or earlier**, never "exactly
  yesterday") and be idempotent, so a skipped or doubled run changes nothing.

### Notifications

The in-app bell (`core/notifications`, §11, spec `docs/specs/2026-11-18-notifications.md`, plan
`docs/plans/2026-11-18-notifications-plan.md`). **Core owns the mechanism; each module owns its
types** and sends through core's exported `NotificationsService` — core never imports a module.

- **Types** are typed keys in `packages/shared/src/notifications.ts` (`NOTIFICATION_TYPES`,
  `<module>.<thing>.<event>`): module, category (`approval` / `reminder`), `canTurnOff` (approvals
  can't be turned off, owner 2026-11-18), default channels, the permission a recipient needs, a
  dedupe prefix and a link builder (a `SCREENS` id + record / query). Texts in
  `locales/<lang>/notifications.json` (`types.<key>.name` / `title` / `body` / `group`, six plural
  forms on `count`); the shared tests fail on a type without them. A notification stores the type key
  and its values (names as `{ en, ar }`), never a sentence (N3). `NotificationTypes` in core is the
  registry (`register` adds one — the tests' test-only type).
- **Sending.** `notify({ type, subject: { entityType, entityId, employeeId? }, params, dedupeKey,
  actorId?, groupKey? })` (or `paramsFor(userId)` instead of `params` when a value depends on the
  reader — asked once per new item) and `resolve({ type, subject, resolution, byUserId? })` write in the
  **current** transaction and throw outside one (`NotificationOutsideTransactionError`), like
  `audit.record()`: a module calls them inside its own change's transaction, so the change and its
  notifications commit or roll back together (N4). A module reacting to *another* module's event does
  it in a must-deliver `@OutboxListener`, whose delivery transaction they join (idempotent through the
  dedupe keys). A job wraps them in `afterCommit.inTransaction`.
- **Recipients (N5)**: active users holding the type's permission through any role (the System admin
  holds every key), at their widest scope (`PermissionsService.scopeFor`), minus the actor (GUESS).
  Scope `all` covers everything; another scope needs the user's linked employee (none → nothing
  scoped, R5) and the **`NotificationScopeResolver`** the module registered for the subject's entity
  type with `registerScopeResolver` — a scoped holder with no resolver makes `notify()` throw (never
  "send to everyone"). Zero recipients is fine.
- **Tables.** `notifications` (recipient kind + id — `user` now, a parent `contact` later, no foreign
  key —, type, group key, actor, `updated_at` = latest item, `read_at`, `resolved_at`),
  `notification_items` (subject, `params` jsonb, dedupe key, resolution, the resolver's name
  `{ en, ar }`; unique `(recipient_kind, recipient_id, type, dedupe_key)`), `notification_deliveries`
  (one per channel enabled when it was made; `in_app` is `sent` at once), `notification_defaults`
  (the school's, per type and channel) and `notification_preferences` (each person's).
- **Dedupe and grouping (N9, N17).** Per recipient, under a transaction-scoped advisory lock on
  (recipient, type, group key): an item whose dedupe key exists is a no-op; otherwise it joins the
  recipient's open (unread, unresolved) notification of the type and group key (default: today on
  the school's clock, `schoolDayOf`), or starts a new one. The unique index settles a race across
  group keys (the loser drops the notification it made). Recipients go in id order, so two
  transactions take the locks in one order.
- **Resolve (N10)**: every open item of the type about the subject, for every recipient, gets
  `resolved_at`, the resolution and who did it (their linked employee's two names, else the account
  name); a notification left with no open item is resolved and stops counting.
- **Reading (N11).** Every route is the signed-in user's own (`@SignedIn`; the recipient comes from
  the token; another person's id → 404): `GET /notifications` (page, limit ≤ 50, `status=all|unread`,
  `category`), `GET /notifications/unread-count`, `POST /notifications/:id/read` / `unread`,
  `POST /notifications/read-all` (`{ upTo }`: only those whose latest item came by then).
  `status=unread` is the count's rule (unread, unresolved, an open item the reader may see), so the
  Unread tab and the bell always agree. Each read
  re-checks every item against the reader's **current** permission and scope with the same resolver;
  an item they may no longer see is left out of `items`, `openCount` and the count (the row stays), and
  a notification with none left is absent (and 404 on read). Read state is `@NotAudited('personal
  read state, not school data')`.
- **Preferences (N13)**: effective = can't be turned off → on in the app; else the person's choice;
  else the school's default; else the type's. `GET` / `PUT /notifications/preferences` (`@SignedIn`,
  `@Audited('core.notification_preferences.update')`; `enabled: null` deletes the personal row) and
  `GET /settings/notifications` (`core.notifications.view`: System admin, HR manager) / `PUT`
  (`core.notifications.manage`: System admin; `@Audited('core.notification_settings.update')` — the
  school defaults and the retention keys, one entry through `SettingsService.setValues`, owner
  `notifications`). A switch's audit line is `<type>:<channel>`, before → after. Errors:
  `NOTIFICATION_TYPE_REQUIRED` (409), `CHANNEL_NOT_AVAILABLE` (409, anything but `in_app`), unknown
  type → 400. A person with the type off in the app gets no notification at all (GUESS).
- **Channels (N7)**: `NotificationChannelAdapter` (`key`, `available()`, how a delivery starts) in
  `channels.ts`: `InAppChannel` and `PushChannel` (live with the VAPID keys; below). Email / WhatsApp
  / SMS later = an adapter, a value in `NOTIFICATION_CHANNELS` and an after-commit sender — no module
  changes. Per-type switches exist for `NOTIFICATION_PREFERENCE_CHANNELS` only (`in_app`); push
  follows the type's in-app switch (`preferenceChannelOf`) — a `push` choice is 409
  `CHANNEL_NOT_AVAILABLE`.
- **Retention (N14)**: core settings `notifications.retention.readDays` / `resolvedDays` / `maxDays`
  (90 / 30 / 365, each 1–3650); the nightly `core.notifications.purge` (02:30, advisory lock) deletes
  what is past them, with items and deliveries. Not audited.
- **HR's reminders (N3, `modules/hr/reminders`).** The daily job `hr.reminders.daily` (07:00 school
  time, advisory lock) works out **today on the school's clock** (`schoolDayOf`), reads the timings
  (HR settings `hr.reminders.*`: contract 30 and 7 days, probation 7 days, lateness check day 25,
  payroll check day 28) and, **one `afterCommit.inTransaction` per type in turn**, the type's open
  items (`NotificationsService.openItems`) and HR's facts. The pure `reminders.pure.ts` decides what
  is due (today or overdue — a missed day is caught up once) and which open items no longer hold;
  those are resolved `done` (`resolve` with a `dedupeKey` for one reminder of a subject: the 30-day
  contract item when the 7-day one is sent), then the due ones are sent. Dedupe keys
  `contract_end:<employee>:<date>:<days>`, `probation_end:<employee>:<date>`,
  `lateness_missing:<month>`, `payroll_missing:<month>`, `payroll_unapproved:<month>`; contract items
  group per school day and window (`2027-05-01:30`). A check day past the month's end is its last
  day. HR's services resolve at the change too, in their own transactions (`HrRemindersService`): a
  moved contract / probation end, a deactivation, a saved lateness month, a created run, an
  approved run ("Approved by …"). Subjects: `employee` and `penalty` (N2) (scoped through `HrNotificationScopes` with
  HR's stage / team rule), `lateness_month`, `payroll_month`, `payroll_run` (whole-school: a scoped
  holder is never told).
- **Screens (N4, option A of `design/mockups/notifications.html`)** — `apps/web/src/core/notifications`:
  the **bell** beside the language switch in the shell (both the phone top bar and the desktop row
  draw one; `NotificationInbox` in `AppShell` holds their one state, so one poll), the unread count
  polled every 60 s while the tab is visible and on focus (`99+`), and the list — a popover anchored
  to the bell from 768px, a full-screen `Sheet` (`side="full"`) below — with All / Unread, the latest
  20, groups opening into their items, deep links (`linkHref`: `SCREENS` path + record + query),
  done rows and Mark all as read (`upTo` = the newest the list showed; on Unread the list is asked
  again at once, as after reading one there — a group being opened stays until the next load). A
  group's title counts its open items (`openCount`); all handled, `types.<key>.groupDone`. Sentences are drawn in
  `lib/text.ts` from the type key and values (names `{ en, ar }`, months, dates, money with its
  label); a single item reads from its own values. **My account → Notifications**
  (`/account/notifications`, `SCREENS.accountNotifications`; My account's routes are `account/(profile)`
  and `account/notifications`, each with its skeleton) is `TypeSwitchList`: one switch per type,
  grouped by module and category, required ones locked, each change saved at once and put back on
  failure, "Reset to school default" (`enabled: null`). **Settings → Notifications**
  (`modules/settings`, `SETTINGS_SECTION_ACCESS.notifications = 'core.notifications.view'`) is the
  same list for the defaults plus the reminder timing (HR rules: `PUT /hr/settings`,
  `hr.settings.edit`) and the retention; defaults and retention follow `core.notifications.manage`,
  so the HR manager sees them read-only. In-app only: no other channel appears in the UI.
- **HR's approvals (N2)** — `modules/hr/notifications/hr-notifications.service.ts`, called by the
  penalty and payroll services inside their own write's transaction (no `RequiresNew`).
  `hr.penalty.awaiting_approval` (subject `penalty` + its `employeeId`, dedupe `penalty:<id>`) on
  record; resolved `approved` / `cancelled` (pending only). `hr.payroll.ready_to_approve` (subject
  `payroll_run`, dedupe `payroll_ready:<month>:<calculatedAt>`) after create / recalculate with no
  pending penalty in the month, the previous one resolved `done` first; resolved `done` by a penalty
  recorded in the month, `approved` on approval ("still a draft" is the reminders'). Its `net` is
  per reader through `notify({ paramsFor })` — only for a holder of `hr.payroll.view` at `all` (R7);
  absent otherwise. `hr.payroll.returned_by_accounting` (subject `payroll_run`, dedupe
  `payroll_returned:<runId>:<returned at>`, one item per return, required — it can't be turned off)
  to the holders of `hr.payroll.approve` when Accounting returns an approved month (§10), sent in
  accounting's return transaction with the month and the reason (`{reason}` is isolated with
  FSI/PDI when the sentence is drawn, like any typed text); resolved `approved` when the run is
  approved again. A `penalty` subject is scoped by `HrNotificationScopes` with the employee rule,
  on the penalty's employee **as the employee is now** (a stage move takes it from the old stage's
  approver). The Penalties screen opens the
  linked penalty (`?penalty=<id>`: its month's list with `PenaltyDetailsDialog` over it; unknown or
  out of scope → not found).

### Installable app and push

The ERP installs as an app and sends Web Push alerts (owner, 2026-11-21; §11 → Push alerts;
`docs/business/recent-changes/2026-11-21-050-pwa-and-push.md`). Web: `apps/web/src/core/pwa`, the
service worker `apps/web/public/sw.js`. API: `core/notifications/push`, the icons in `core/settings`.

- **Manifest** — `GET /manifest.webmanifest?lang=en|ar` (a route handler, `app/manifest.webmanifest`),
  linked per language by the root layout: the school's name in that language and its logo's icons,
  from the public settings endpoint the shell uses (`getSchoolBranding`) — never a hard-coded school.
  `id` and `scope` `/`, `start_url` `/<lang>`, `display: standalone`, colours `APP_THEME` (the
  `--primary` / `--background` tokens; a test keeps them equal). The layout also sets the favicon,
  the Apple touch icon, `apple-mobile-web-app-capable` / `-title` / status bar, and `theme-color`.
- **Icons** — `GET /files/app-icon/<name>?v=<version>` (public, `FilesController`), `APP_ICONS`:
  192 and 512 (`any`: the logo on white), maskable 512 and the Apple touch icon 180 (the logo on a
  white disc in a teal square, inside the safe zone), favicon 32, and a generic white badge 96 for
  Android's status bar. `AppIconsService` draws each with **sharp once per logo** and keeps it in
  `uploads/app-icon/<version>-<name>`; later requests read the file. The version is a hash of the
  logo's URL (`appIconVersion`, shared: each upload has a new file name), so a new logo means new
  URLs; responses are `public, max-age=31536000, immutable` and a URL without `v` is a 404. No logo
  (or an unreadable one) → a generic mortarboard icon. Old versions' files are deleted when a new one
  is first drawn.
- **Service worker** (`/sw.js`, scope `/`, registered by `ServiceWorkerRegistrar` in the root
  layout, production builds only, `updateViaCache: 'none'`). **Pages (navigations) always come
  from the network** (navigation preload); only a failed fetch shows the cached offline page of the
  path's language (`/offline.html?lang=…`, a route handler with the school's name and its icon
  inlined — nothing personal, the one HTML it stores). **API calls, server actions and anything
  not a GET are never touched.** Cache-first only for content-hashed static files: `/_next/static/`
  (JS, CSS, fonts) and `/files/app-icon/…?v=` — at most 300 entries. CLAUDE.md rule 7's spirit:
  nothing per-user is ever stored. **Updates**: a changed `sw.js` installs in the background,
  `skipWaiting()`s, deletes old caches on activate and never `clients.claim()`s — open tabs keep
  working, the next load runs on it; since nothing it stores can go stale, there is no stale shell.
- **Push devices** — `push_subscriptions` (per user per browser: endpoint (unique), the browser's
  keys, browser / system from the user agent, the device's language, created / last used, revoked
  at and why — `removed`, `expired` (404 / 410), `replaced` (over `PUSH_DEVICES_MAX` = 20)).
  `GET /notifications/push-devices` (`{ available, publicKey, devices }`; a device carries an
  `endpointHash`, never its endpoint — the browser hashes its own to find "This device"),
  `POST /notifications/push-devices` (subscribe; https endpoints only in production),
  `POST /notifications/push-devices/unsubscribe` (`{ endpoint }`), `DELETE /notifications/push-devices/:id`
  — all `@SignedIn`, the person's own (another's id → 404). **Audited** (`core.push_device.add` /
  `.remove`): unlike read state (`@NotAudited`, personal), a device decides where the school's
  notifications (names, approvals waiting) are shown — the same reason per-type preferences are
  audited. Turning alerts on again on one's own active device (a language refresh) writes no entry.
- **Sending** — `notify()` adds a `push` delivery (`pending`) for a recipient who gets the type in
  the app and has an active device, and publishes the must-deliver `core.notification.push_requested`
  (`{ notificationId, recipientId }`) **in the change's transaction**; `PushNotificationListener`
  sends after the commit (outbox: retries, never blocks or fails the change). It reads the
  notification as the reader sees it **now** (`NotificationInbox.findVisible`, N11 — read, handled or
  no longer visible → nothing), writes the alert per device in its language (`pushMessageFor`: the
  bell's title and line, a group's count, the same deep link; **no money, no typed text** —
  `PUSH_HIDDEN_PARAMS`), and sends it through `PushSender` (`web-push` encrypts aes128gcm and signs
  VAPID; `fetch` with a 10 s timeout; TTL 1 day; `topic` = the notification, so a group's next alert
  replaces the last; urgency high for approvals). 404 / 410 → the device is revoked. Retried only
  when no device took it (429 / 5xx / timeout) — never a second copy to a device that got it.
- **VAPID keys** — env `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` /
  `https:`), all three or none (`vapidFrom`); none → push not available ("not set up on this
  server"). `pnpm run setup` generates a pair for a fresh clone; each environment has its own, never
  committed. Changing the pair invalidates every device (they must turn alerts on again).
- **Web** — My account → Notifications: `DeviceAlerts` above the per-type list (the switch, its
  states — `insecure`, `ios-install` (Safari on iPhone / iPad outside the Home Screen app),
  `unsupported`, `denied`, `not-configured` — and My devices); My account: `InstallApp` (the browser's
  `beforeinstallprompt`, kept by `install-prompt.ts`; the iOS steps; installed). Signing out
  (`forgetDeviceThenSubmit`) unsubscribes this browser first (≤ 2 s). Endpoints in
  `core/pwa/apis.ts`; the browser's abilities in `browser.ts` (tests stand in for any browser).
- **Needs https** (or `localhost`); iOS / iPadOS push only from the Home Screen app, 16.4+.

### Deliberate shortcuts

The core rules are standard modular-monolith practice: one front door per module, one-way
dependencies, no cycles, owner-only writes, events for side effects, heavy rules as pure tested
functions. In two places we are deliberately looser than the strict version. These are choices,
not mistakes:

| Our choice | Strict version | Why ours is fine here | Cost, and how to tighten later |
|---|---|---|---|
| Read other modules' tables directly | Only through the owner's API or a copied read model | One team, one database; saves a lot of code | A column change can break another module's query. Tests and review catch it. Move a hot spot behind a service if it keeps breaking |
| Fire-and-forget events stay in memory | Every event through the outbox | Only notices and cache refreshes are fire-and-forget; anything whose loss leaves data wrong or someone untold is must-deliver (outbox) | A crash between the commit and a fire-and-forget listener loses that side effect. Move the event to `MUST_DELIVER_EVENTS` if that ever matters |

The strict versions mainly pay off for systems that will be split into separate services, or that are
built by many teams. Neither applies here.

### HR module

The first module built, and the first demo for the client (payroll and penalties; details pending).

- **Placement:** right above `core`. HR depends on nothing but `core`, so it can be built, tested
  and demoed alone.
- **Employee ≠ user.** HR owns `employees`; `core` owns `users`. An employee can optionally be
  linked to a user account. Some staff (drivers, cleaners) never log in, and teachers are linked to
  classes and subjects later through academics.
- **Staff attendance lives in `hr`; student attendance lives in `attendance`.** Staff attendance
  feeds penalties and payroll; student attendance feeds parent alerts and reports. They change for
  different reasons, so they stay apart.
- **Payroll and penalties are heavy rules:** they go in HR's `domain/` folder as pure, unit-tested
  functions. Insurance and tax rules are confirmed with the school's accountant before they are
  built.
- **Known pressure point: payroll inputs from academics.** If teachers are paid for extra classes,
  substitutions or teaching load, payroll needs timetable data, which points upward. Handle it
  without a cycle, simplest first:
  1. **Read:** payroll reads teaching-load data from academics' tables (a read query, no code
     dependency).
  2. **Events:** academics emits `teaching.load.recorded`; HR stores what payroll needs in its own
     table.
  3. **Dependency inversion:** HR defines an interface ("extra paid hours for employee X this
     month"); academics implements and registers it.
- **Dashboard charts** (owner, 2026-11-21): `GET /hr/dashboard/analytics?months=6|12`
  (`hr.dashboard.view_analytics`), the query validated by the shared zod schema
  (`dashboardAnalyticsQuerySchema`, through `common/pipes/SchemaPipe`). The API works out every
  figure (`dashboard/analytics.pure.ts`, from aggregates in `DashboardAnalyticsRepository`, which
  also reads accounting's worked-out months — a read, never a write); each part follows its
  screen's permission and scope. The web draws them with small inline-SVG components
  (`modules/hr/dashboard/charts/`), no chart library.
- **Contracts** (spec `docs/specs/2026-11-24-contracts.md`, `modules/hr/contracts`): one
  `employee_contracts` row per contract year, kept forever (`employee_id` is `ON DELETE RESTRICT`;
  test cleanups delete contracts first, `test/helpers/employees.ts`). A partial unique index allows
  one `ACTIVE` per employee — **it lives only in SQL** (Prisma can't declare it), so a generated
  migration that drops `employee_contracts_one_active_per_employee` must be edited; the employee's `contract_start` / `contract_end` mirror the current one
  and are written only by `ContractsService` (the employee DTO no longer takes them on an edit;
  `EmployeesService.create` writes the first contract through `ContractRecords`, which exists apart
  from `ContractsService` so the employees service can use it without a cycle). Every decision
  locks the contract rows first (`FOR NO KEY UPDATE`, id order), refuses the actor's own contract
  (`OWN_CONTRACT`, needs a linked account — `hr.contracts.manage` is in `PAY_AND_PENALTY_KEYS`) and
  is one `hr.contract.*` entry; bulk renew is all or nothing (409 `CONTRACTS_NOT_RENEWABLE`, the
  refused rows in `data`). The renewal list (`GET /hr/contracts?year&decision&stageId&search`) is
  one raw query for the "needs action first" order (search through the employee's generated
  columns, `searchColumnsSql`) and one for the five tiles; the rows are read back with Prisma.
  Pure rules (decisions, notice timing, the early termination window, renewal dates, the paid
  month check) are in `packages/shared/src/rules/contracts.ts`. The school calendar is HR's
  `school_calendars` table, one row per contract year (`GET/PUT /hr/settings/school-calendar/:year`);
  a contract reads, per purpose, the calendar whose term falls inside it (`pickCalendar`: term 2 for
  the notice window, term 1 for early termination), returned on each row as `calendars`. A renewed
  contract can be ended (its next contract becomes `CANCELLED`); a new contract is
  `POST /hr/employees/:id/contracts`; the school's not-renewing is undone with
  `/:id/not-renewed/undo`. Writes check both `hr.contracts.view` and `hr.contracts.manage` scopes.
  The current season's list carries over earlier years' rows still needing action. Withdrawing a
  notice or undoing a not-renewing sets `reminders_rearmed_at`, which gives "Contract ends soon" a
  new dedupe key (the earlier item was resolved by the decision).
- **Events HR publishes** (for higher modules to react): `hr.employee.hired`,
  `hr.employee.updated` (fire-and-forget), `hr.employee.deactivated` and `hr.payroll.approved`
  (must-deliver). Details: `docs/EVENTS.md`.

### Enforcing the module rules

These are enforced by tools that fail the build, not by memory. Set them up in the foundation,
before the first business module, so there are never old violations to clean up.

**1. Lint (fails in the editor and in CI).** Extends the house lint config, which already keeps
Prisma inside repositories and stops one module importing another's repository. Added boundary
rules (`eslint-plugin-boundaries` or `no-restricted-imports` patterns):

- A module imports another module **only through its `index.ts`**. Deep imports
  (`modules/students/repositories/...`, `modules/students/services/...`) are errors.
- Dependencies point downward only:
  - `modules/` may import `core/` and `common/`
  - `core/` may import `common/` but never `modules/`
  - `common/` imports neither `core/` nor `modules/`
- `packages/shared` imports no framework: no NestJS, React, Next.js or Prisma.
- The same rules apply to the frontend: `modules/` ↔ `index.ts` only; `core/` and `shared/` never
  import from `modules/`.
- The lint config's folder constants point at `src/modules/` (see `CLAUDE.md`).

**2. Dependency check in CI.** `dependency-cruiser` runs on every PR, backend and frontend:

- Fails on **circular dependencies**, between modules or inside one.
- Fails on any import that breaks the allowed direction (see Module order):
  `core` ← `hr` ← `academics` ← `students` ← the other business modules.
- Fails on imports of another module's internals (a second check behind the lint rules, in case a
  rule is disabled locally).
- Fails when a file in a module's `domain/` folder imports anything but its own folder and
  `@school-erp/shared` — no Nest, Prisma, database, services, repositories or I/O
  (`api-domain-is-pure`; specs excluded).
- Generates the module dependency graph as a CI artifact, for reviews and onboarding.

**3. NestJS module encapsulation.** Each module's `@Module({ exports: [...] })` lists only its
public services. Repositories, domain classes and internal services are never exported. If one
module tries to inject another module's repository, the app refuses to start, so tests and CI fail
too.

**Table ownership: "read anything, write only your own tables, through your own repository."**

- **Writes:** only the owning module writes its tables. This is already enforced because Prisma
  calls live only in repositories and repositories are never exported. To change another module's
  data, call that module's service.
- **Reads:** a repository may `include` or join other modules' tables **for reading**. A fees list
  showing student name and class is a normal query. Reports are read queries in the module that
  owns the report.
- **Cross-module writes:** call the other module's service. Use an event for side effects that can
  happen afterwards (notifications, SMS).
- **Lookup tables** (academic years, grades, classes, subjects) belong to `academics`. Everyone
  references them; only `academics` changes them. **Stages** belong to `core` (school structure),
  because HR needs them and sits below academics.
- **One `schema.prisma` file**, grouped by module under comment headers
  (`// ── fees ──`), so ownership is visible without splitting files. One migration history.
- **Migration conflicts:** before merging a PR with a migration, rebase on the latest `dev`. If
  `dev` has a newer migration, delete yours and regenerate it. One migration per PR; never edit a
  merged migration.

**4. CODEOWNERS and branch protection.** Changes to the lint config, the dependency-cruiser config,
`core/`, `common/`, `shared/`, `packages/` and the schema need the lead's approval, so nobody can
quietly loosen a rule.

### Where shared code goes

- **`core/`** — shared *business* foundation every module relies on (auth, users, roles,
  settings, feature flags, audit, notifications, files). Real modules, with tables.
- **`common/`** (backend) / **`shared/`** (frontend) — shared *technical* code with no business
  meaning (base repository, guards, decorators, filters, UI kit, API client, formatting).
- **Everything else stays in its module.** Code moves to `common/`/`shared/` only when a second
  module actually needs it.
- **`packages/shared`** — the only code shared by api and web.

### Search

One fold and one matching rule for every search, in the database and in memory (owner, 2026-11-22),
so "احمد" finds "أحمد", "عبدالرحمن" finds "عبد الرحمن" and "mona" finds "Moná".

- **The fold.** `searchKey` (`packages/shared/src/search.ts`) and the database's IMMUTABLE
  `search_fold(text)` (migration `20261122100000_search_fold`) do the same thing: NFD, drop Latin
  combining accents (every accented Latin letter that decomposes; ø, æ, ł, đ, ß, ı stay — no
  `unaccent` extension), Arabic marks U+064B–U+0670 and the tatweel; fold أ إ آ ٱ → ا, ى → ي,
  ة → ه, ؤ → و, ئ → ي; lower-case; every whitespace-like character (NBSP, tabs, newlines, the U+2000
  spaces) becomes a space and zero-width ones (U+200B–U+200F, U+FEFF) are dropped; runs collapse,
  ends are trimmed. The API e2e spec `search-fold.e2e-spec.ts` runs the shared `SEARCH_FIXTURE`
  through both and fails if they differ — change both, or neither.
- **The database keeps the search text itself.** Each searched table has two
  `GENERATED ALWAYS … STORED` columns: `search_text` = `search_fold` of its searched columns joined
  by spaces (employees: code and both names; users: name and email; roles, stages, departments, job
  titles and violations: both names; audit entries: the record's name in both languages; payroll and
  accounting payroll lines: code, both names, and national id on HR's), and `search_compact` = the
  same with every space removed. Each has a `pg_trgm` GIN index, so a contains search is indexed.
  Prisma declares them `String? @default(dbgenerated())`; the client omits them from every row
  (`SEARCH_OMIT` in `database.service.ts`) and the app never writes them (a unit test scans for it).
- **The matching rule** (`searchWhere` in `apps/api/src/common/repositories/search.ts`): fold the
  query with `searchKey` and split it into words; a row matches when **every word** is contained in
  `search_text` (any order, partial words), **or** the query without spaces is contained in
  `search_compact` (joined and split names, both directions). `%`, `_` and `\` are literal. It is a
  Prisma where fragment, nested under a relation for a search through one (penalties: the
  employee's or the violation's), and goes through `BaseRepository.findAllWithPagination`'s
  `search`; paging, totals and order stay in the same query. `searchSql` is the raw-SQL twin for an
  expression with no columns (the Activity people picker's latest name — a handful of rows, no
  index). Code-only look-ups (Activity finding records by employee code) use `codeContains`.
- **In memory** (a month's lateness, the penalty catalogue, a picker's own short option list),
  `matchesSearch` applies the same rule to the same fold.

## Repository layout

```
school-erp/
├── apps/
│   ├── api/                          ← NestJS
│   ├── web/                          ← Next.js (the ERP)
│   └── website/                      ← Next.js (the school's public website; careers first)
├── packages/
│   └── shared/                       ← zod schemas, API types, keys, enums, locales, tokens
├── deploy/
│   ├── docker/                       ← Dockerfile.api, Dockerfile.web, Dockerfile.website, production compose
│   ├── schools/                      ← _template.env, <school-slug>.env (not in the image)
│   └── scripts/                      ← new-school, deploy-school, deploy-all, backup-school
├── docs/
│   ├── PROJECT.md  ARCHITECTURE.md  CONVENTIONS.md
│   ├── BUSINESS_LOGIC.md             ← short index
│   ├── business/                     ← one file per business section
│   ├── DESIGN.md
│   ├── specs/
│   └── BUILD_LOG.md
├── .github/
│   ├── workflows/                    ← CI: lint, typecheck, test, build image
│   ├── CODEOWNERS
│   └── pull_request_template.md
├── docker-compose.yml                ← local development
├── CLAUDE.md
└── package.json                      ← workspaces
```

### Backend — `apps/api`

```
apps/api/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed/                         ← default settings, default roles
├── src/
│   ├── main.ts
│   ├── app.module.ts                 ← loads core + modules (optional ones by flag)
│   ├── config/                       ← env loading + validation (only place process.env is read)
│   ├── database/                     ← DatabaseService (Prisma)
│   ├── common/                       ← technical, no business
│   │   ├── repositories/             ← base.repository.ts
│   │   ├── interfaces/
│   │   ├── decorators/               ← @CurrentUser, @Public
│   │   ├── guards/                   ← JWT auth (the permission guard is core/permissions)
│   │   ├── filters/  interceptors/  pipes/
│   │   ├── errors/
│   │   ├── i18n/                     ← server messages (en, ar)
│   │   └── utils/                    ← pure: dates, money, numbers
│   ├── core/                         ← business foundation
│   │   ├── auth/  users/  roles/  sign-in-limit/
│   │   ├── settings/  feature-flags/  school-structure/
│   │   ├── audit/  jobs/  events/  notifications/  files/
│   │   └── core.module.ts
│   └── modules/
│       ├── hr/                       ← employees, departments, contracts, staff attendance,
│       │                               leave, penalties, payroll (built first)
│       ├── academics/                ← years, terms, grades, classes, subjects, teacher assignments
│       ├── students/                 ← students, guardians, enrollment
│       ├── admissions/
│       ├── attendance/               ← student attendance (staff attendance is in hr)
│       ├── fees/
│       ├── exams/                    ← exams, marks, report cards
│       ├── communication/            ← announcements, templates (uses core/notifications)
│       └── transport/                ← optional
└── test/e2e/
```

Inside a module (`modules/fees/`):

```
modules/fees/
├── fees.module.ts
├── index.ts                          ← public API: exports the services other modules may use
├── controllers/                      ← route, DTO, guard, delegate — no Prisma, no rules
├── services/                         ← business rules
├── domain/                           ← pure rules (fees + exams only)
├── interfaces/                       ← IFeePlansRepository, IPaymentsRepository
├── repositories/                     ← every Prisma call, extends BaseRepository
├── dto/                              ← class-validator request contracts
├── events/                           ← its listeners (events are published through core/events)
└── __tests__/
```

No `entities/` folder: row types come from `@prisma/client`.

### Frontend — `apps/web`

```
apps/web/src/
├── app/                              ← routes only, thin
│   └── [locale]/                     ← en | ar; layout sets dir and loads branding
│       ├── (auth)/login/  set-password/   ← sign-in; the forced new password (P3)
│       └── (dashboard)/              ← sidebar + topbar layout
│           ├── page.tsx
│           ├── students/  fees/  attendance/  exams/  settings/  activity/
│           └── transport/            ← hidden when the flag is off
├── lib/                              ← the API layer at the top, everything else in concern folders
│   ├── api.ts                        ← apiFetch (server only)
│   ├── handleResponse.ts  callApi.ts  fetch-cache.ts  revalidate.ts  upload*.ts  types.ts  …
│   ├── error-tracking/               ← the SDK start (server and browser)
│   └── security/                     ← security headers and the nonce CSP
│                                       (no other file directly in lib/: src/test/lib-folders.guard.test.ts)
├── core/                             ← shared business pieces
│   ├── auth/                         ← session, current user, <Can permission="…">
│   ├── settings/                     ← settings, feature flags, branding → CSS variables
│   ├── navigation/                   ← sidebar menu, filtered by flags + permissions
│   ├── employees/                    ← EmployeeLink: every employee name opens the profile
│   │                                   (plain text without hr.employees.view)
│   ├── audit/                        ← activity log pieces: apis.ts (GET /audit…), timeline,
│   │                                   entry text (sentences, field labels), record History
│   ├── notifications/                ← the bell and its list, the per-type switch list,
│   │                                   My account → Notifications (§11, N4)
│   ├── pwa/                          ← the installable app: manifest, offline page, service worker
│   │                                   registration, Install app, Alerts on this device (§11)
│   └── academic-year/                ← year switcher, current-year context
├── shared/                           ← shared technical pieces
│   ├── components/ui/                ← shadcn kit, plus PersonAvatar: the one avatar for every
│   │                                   person (employees, and users through their linked employee)
│   ├── components/layout/            ← Sidebar, Topbar, PageHeader, EmptyState
│   ├── components/form/              ← fields for react-hook-form + zod
│   ├── hooks/
│   ├── utils/                        ← formatting: dates, EGP, numbers per locale
│   └── providers/
├── store/                            ← Zustand stores
├── modules/
│   ├── hr/  academics/  students/  admissions/  attendance/
│   ├── fees/  exams/  communication/  transport/
│   ├── accounting/                   ← Payroll (HR's approved months + taxes) and Payroll taxes (§10)
│   ├── settings/                     ← the Settings screen
│   ├── access/                       ← Users, Roles, My account (P3)
│   └── activity/                     ← the Activity screen (filters panel, today's counts, paging)
└── middleware.ts                     ← locale + auth routing
```

Inside a module (`modules/fees/`):

```
modules/fees/
├── index.ts                          ← public exports (pages, pickers other modules may use)
├── apis.ts                           ← "use server" endpoints, built on lib/api.ts
├── pages/                            ← page components rendered by app/ routes
├── components/
├── schemas/                          ← zod (or imported from packages/shared)
├── i18n/                             ← en.json, ar.json (identical keys)
└── types.ts
```

Frontend rules:

- Route files only render the module's page component.
- Modules import each other only through `index.ts`.
- Hide what is switched off (feature flags) and what the user may not do (`<Can>`); the backend
  still enforces both.
- RTL: logical classes only (`ms-`/`me-`, `start`/`end`); transforms and chevrons get explicit
  `[dir="rtl"]` overrides.
- Counts in text use plural forms: the message is `{ "zero", "one", "two", "few", "many", "other" }`
  (the same keys in `en` and `ar`; English only reads `one` / `other`) and `t(key, { count })` picks
  the form by the language's plural rules — "1 entry", "سجلان", "12 سجلًا".
- Small controls reach 44 × 44px on touch screens and phone widths with the `tap-target` utility (an
  invisible hit area; desktop density unchanged). Search boxes never show the browser's own "×".
- Every list with a search or filters has `ClearFilters` (`shared/components/form/filter-controls`,
  owner 2026-11-18): "Clear filters · n" at the toolbar's inline end and in its "No results" state,
  shown only while something narrows the list; one click resets the search, every filter and the
  page in one URL update and brings the list's top back into view. A period (a month) is not a filter.
- **Lists are the server's (owner, 2026-11-21; `docs/CONVENTIONS.md` → Lists).** The API pages,
  searches, filters, orders and totals every list; the browser shows the page it got. Plain lists
  answer `data` (the page) + `meta` (`total`, `page`, `limit`); a list whose screen also shows
  figures over the whole filtered set answers `ListPage` as `data` — `{ items, total, page, limit }`
  plus those figures: the accounting month's lines (`GET /accounting/payroll/:month/lines?search&
  insurance&page&limit` with `totals`, the statement's subtotals per group), the month's lateness
  (`GET /hr/lateness?month&search&page` with the month's `totals`), and a payroll run's lines
  (`GET /hr/payroll-runs/:id?…&page&limit`: `lines` + `linesPage`). Rows the service works out in
  memory (lateness days from today's rule) are paged with `pageOf` and searched with the shared
  matcher (Arabic letter variants folded); rows read straight from a table page in their repository.
  Lookup lists (stages, departments, job titles) answer the whole list without `page`/`limit`/
  `search`/`ids` and a page with them; pickers always ask for a page (`useServerOptions`, 20 a
  page). Print and Excel read every line from the API (pages of 500), not the page on screen.
  `DataTable` refuses more rows than its page size outside production (`assertServerPage`), and
  `src/test/server-lists.guard.test.ts` scans the app for client-side list idioms.
- Branding (name, logo, colours) loads from settings into CSS variables — for the shell, the
  dashboard and the tab titles always from `GET /settings/school/public` (`getSchoolBranding`), so a
  user without `core.settings.view` sees the school's name too; only the Settings screen reads
  `GET /settings/school`.

#### Skeletons match their screens (`data-skeleton-block`)

Every skeleton has the shape of the screen it stands in for, and a change to a component that
doesn't update its skeleton fails CI (owner, 2026-11-18).

- **Build skeletons from the screen itself.** A list or table screen takes `rows={undefined}` (or
  `entries`, `roles`…) for its first load and draws its own header, toolbar, filters, count, skeleton
  rows and pagination — the route's `loading.tsx` renders that component (`EmployeesList`,
  `UsersList`, `RolesList`, `ActivityView`, `PenaltiesList`, `LatenessBoard`, `RunsList`). A form
  renders itself under `SkeletonMask` with empty values (`EmployeePageSkeleton`, the settings
  forms). Hand-drawn skeletons are the exception and use the screen's own frames (`PageHeader`,
  `FormCard`, `DetailsCard`, `StatTile`, the payslip card).
- **Payroll tables: page size and sticky header** (owner, 2026-11-19). Every payroll table passes
  `pagination.pageSizes = PAYROLL_PAGINATION.pageSizes` (10–500) with `onLimitChange` (a "Rows per
  page" picker in `Pagination`) and `scrollHeight="screen"` (the table view scrolls inside a box of
  about the screen's height with sticky column names; print is unaffected). A table drawn as cards
  on every width (`cardsBelow="always"`, the Approved payroll month) caps its cards the same way from
  `md` up — the search above and the pagination below stay in sight — while a phone lets them flow
  with the page, since a scroll box inside a scrolling page is worse on a phone (owner,
  2026-11-21); a table's phone cards stay uncapped. The API's
  payroll lists (`GET /hr/payroll-runs`, `/hr/employees/:id/payroll-lines`, `/accounting/payroll`)
  take `PayrollPaginationQueryDto` (`limit` ≤ 500); every other list keeps `limit` ≤ 100.
- **Mark the main blocks.** The screen and its skeleton carry the same `data-skeleton-block="<name>"`
  on their main content blocks. The shared pieces already do: `PageHeader` (`header`, and inside it
  `header-breadcrumbs`, `header-status` and `header-actions` — so a skeleton missing the status pill
  or the buttons row, or drawing it at another width, fails; owner, 2026-11-21: draw them with
  `SkeletonPill` / `SkeletonButton` around the loaded wording and icon, which lays it out invisibly
  so the bar is as wide in every language — give `SkeletonButton` the loaded button's `variant`, as
  only a bordered one is 2px wider (the `skeleton-button` guard test; CI 2026-12-01) — and trace the state most people open: a pending
  approved month, an approved run, an active employee), `DataTable`
  (`table`, `table-toolbar`, `table-head`, `table-row`, `table-card`, and with a `footer` totals row
  `table-foot` / `table-card-foot`), `Pagination`
  (`pagination`), `StatTile` (`tile`), `FormActionBar` (`form-actions`), `SectionPanel`
  (`section-panel`), `FormCard` (`form-card`); screens mark their own cards, panels and filters.
  Two optional attributes: `data-skeleton-each` on a list's items (a run of them counts once, as
  tall as its shortest item — how many arrive and whose name wraps is data), and
  `data-skeleton-measure="width"` on a block whose height follows the data (a table, the timeline);
  everything else must match (the History tab's pagination too, since T28 gives every record
  entries). A `DataTable` whose phone cards grow
  with their text passes `cardHeightsVary` (penalties: long violation names). A `DataTable` whose
  very presence is data — the payroll taxes statement's Insured / Not insured groups, either of
  which can be empty (an empty state) one month — passes `skeletonBlocks={false}` and is measured
  as part of the block around it (its pagination too, which an empty group doesn't draw).
- **Text that wraps is drawn as its own text.** A bar can't wrap, so where a loaded line usually
  wraps (a header description, a tile's sub line, the History sentence) the skeleton renders the
  same sentence — worded with typical values — through `SkeletonProse` (transparent text on a bar
  per line), and `StatTile` lays a typical figure out invisibly under its bar (`placeholder`).
- **The check:** `apps/web/e2e/23-skeletons.spec.ts` (desktop) and `23-skeletons-phone.spec.ts`
  (phone), in English and Arabic, one pass per screen (`e2e/support/skeletons.ts`). It opens the
  screen with JavaScript off — the server streams the skeleton first and the real content stays
  hidden — reads every visible block, then opens it normally and reads them again. Same blocks, same
  order, each width and height within ±8px (or ±5% above 160px), else it fails with the list of
  differences. A new screen with a skeleton is added to `SKELETON_SCREENS` and its `loading.tsx`
  folder to `SKELETON_ROUTES` (`e2e/support/skeleton-screens.ts`); the unit guard
  `src/test/skeleton-coverage.guard.test.ts` fails on any `loading.tsx` not listed there (the
  Approved payroll pages of #171 were missed until 2026-11-21).
- **A nested route's skeleton is its parent boundary's on a hard load.** A `loading.tsx` wraps every
  route below it, and a first visit shows the outermost one. So lists live in a `(list)` route group
  (`employees/(list)`, `payroll/(list)`, `users/(list)`, `roles/(list)`) to keep their skeleton off
  `new` and `[id]`, and `employees/[id]/loading.tsx` draws the page being opened (the edit form, or
  the profile over the opened tab's skeleton).

#### Error pages

Not found and error screens (owner's pick: option 2 of `design/mockups/error-pages.html` on the
`design` branch, "Big number, light art"; 2026-11-23). The art is fixed inline SVG
(`shared/components/errors/error-art.tsx`): a soft-3D teal "404" whose 0 is a sunflower ball, and a
calm sunflower "!" in a ring. Its float and sparkle stop under `prefers-reduced-motion`. Every screen
moves focus to its heading and sets the tab's title. The words live in `ui.errorPages` (EN/AR).

| What happened | File | Screen |
|---|---|---|
| A wrong address under `/<locale>/`, or with an extension (`/x.php` → `/en/x.php`) | `app/[locale]/[...missing]/page.tsx` → `app/[locale]/not-found.tsx` | Outside the shell: "Page not found", **404 status**. Back to the dashboard when signed in, Sign in when not (`hasLiveSession`, the proxy's own token check, with no API call) |
| An unknown `/api/…` (route handlers, never pages) | `app/api/[...missing]/route.ts` | A JSON 404 in the API's envelope (`{ success: false, error: 'NOT_FOUND' }`), `no-store` |
| A missing, out-of-scope or forbidden record or page | `app/[locale]/(dashboard)/not-found.tsx` | In the shell: "We couldn't find that page", the same words for all three. Status 200 once the page has streamed (Next can't change it then) |
| A dashboard page fails | `app/[locale]/(dashboard)/error.tsx` → `RouteError` | In the shell: "Something went wrong", Try again (`router.refresh()` + `reset()`), Back to the dashboard, the **reference code** with Copy. One boundary for every section |
| The sign-in pages fail | `app/[locale]/(auth)/error.tsx` | The same screen, without Back to the dashboard |
| The root layout fails | `app/global-error.tsx` | Standalone: its own `<html lang dir>` (from the first path segment), system fonts, one inline SVG, inline styles, a reload button. Nothing of the app's CSS, fonts or providers |

- **Signed out on an unknown section** (`/en/nope`): the proxy lets it through to the 404 (with Sign
  in) instead of sending the visitor to sign in. Known sections still go to sign in, so a deeper wrong
  address there (`/en/employees/x/y`) reveals nothing. The sections are `APP_SECTIONS`
  (`core/auth/routes.ts`). `routes.test.ts` fails closed: it knows every route group under
  `app/[locale]`, and each group's every top-level folder must be in `APP_SECTIONS` or in its public
  allow-list with a reason. A new group or section fails until someone decides. The smoke-only `e2e`
  section is in the list only in an e2e build. **No second redirect in the dashboard layout:** a null
  user there also means the API is unreachable, and sending that to sign in would loop (the proxy
  sends a live token back from sign-in to the dashboard); a refused session already goes through
  `apiFetch`'s 401 → refresh → sign in.
- **The reference code is Next's `error.digest`.** For an error thrown while rendering on the
  server, Next sends the browser only a digest, never the message. The web server logs the error
  under the same digest twice: Next's own log (the stack, then `digest: '<code>'`), and one JSON
  line from `src/instrumentation.ts` (`onRequestError`):
  `{"level":"error","msg":"web request error","digest":"<code>","method":…,"path":…,"route":…,"type":…}`.
  The path is logged without its query, and the message isn't repeated (Next's own line has it). **To find what a person quoted:** on the server,
  `docker logs <the school's web container> 2>&1 | grep '<code>'` (in Coolify, the web app's
  **Logs** tab, searched for the code). An error thrown in the browser has no digest. It gets a short
  random code (`C-XXXXXX`), which is logged to the browser console with the error
  (`[error-ref C-XXXXXX]`), so only a screenshot of the console ties it to the error.
- **Under the CSP:** every one of these pages is dynamic, so Next's scripts carry the nonce.
  `global-error` uses a `<style>` element and inline style attributes (`style-src 'unsafe-inline'`)
  and no inline event-handler attributes. Pages are never cached (`private, no-store`). The proxy
  sees every address but Next's internals, `/api/…`, `/files/…` and the app's own files with an
  extension (`favicon.ico`, `sw.js`, `manifest.webmanifest`, `offline.html`), so a missing `/x.php` gets
  the nonce CSP and its language. A static CSP for the skipped paths wouldn't work for pages: Next's
  inline bootstrap scripts need the per-response nonce. So no page is served there: `/api/…` is
  JSON (above), `/files/…` is the API's, `/_next/…` is Next's own.
- **No `global-not-found`:** `[locale]` matches every first segment and `[...missing]` every
  rest, so no address is ever unmatched and Next never uses one. A `notFound()` from the root layout
  itself (a first segment that isn't a language on a path the proxy skips, in practice only
  `/favicon.ico`) is Next's built-in 404; `experimental.globalNotFound` didn't change that (CI,
  #267), so it was removed.
- **Smoke-only pages** (`page.e2e.tsx`): `(dashboard)/e2e/server-error` (throws in the shell) and
  `(e2e)/e2e-root-error` (throws outside every boundary, so it reaches `global-error`). They are
  pages only when the build has `NEXT_PUBLIC_E2E_HOOKS=true` (`next.config.ts` → `pageExtensions`,
  set by `scripts/smoke.sh`). In every other build the files aren't routes, and the addresses are a
  plain 404. Checked by `e2e/35-error-pages*.spec.ts`.

### `packages/shared`

Plain TypeScript, no framework imports.

- Permission keys (`fees.refund`), setting keys and their value types, module/flag keys
- Default roles, shared enums (attendance status, payment method, student status…)
- zod schemas and API types (written at the contract stage)
- Locale files and design tokens

A change here affects both apps at once, so it is lead-reviewed.
