# Plan — Recruitment and the careers website (2026-12-03)

Draft for the owner's approval; **no code until he approves the spec and this plan.** One task, one
branch (`feature/recruitment-<task>`), one PR into `dev`, each saying
`Plan: docs/plans/2026-12-03-recruitment-plan.md`. Every brief says: merge the latest `origin/dev`
before opening the PR.

## Spec

- Spec: [`docs/specs/2026-12-03-recruitment.md`](../specs/2026-12-03-recruitment.md) (draft, with
  owner questions 1–8 and the questions for the school's HR in Arabic).
- Business section: **§12** [`docs/business/12-recruitment.md`](../business/12-recruitment.md) (new,
  all Planned / GUESS), index line in `docs/BUSINESS_LOGIC.md`, §8's Recruitment line, recent change
  `docs/business/recent-changes/2026-12-03-066-recruitment-planned.md`.
- Architecture: `docs/ARCHITECTURE.md` → **Public website (`apps/website`) and the internal service
  API** (new), Hosting (the fourth app, the `careers.` and `/careers` domains), Module order
  (`recruitment`), Repository layout.
- **Business doc changes when built** (each in the PR that builds it, with its recent-changes file):
  §12's GUESS lines become "enforced" as they land; §2 gets the six permissions and their starting
  roles; §7 the four settings; §9 the recruitment actions and the "website" actor; §11 the two
  notification types.

## Scope / out of scope

**In:** the `recruitment` module (API + ERP screens): job posts with questions and statuses, the
deadline close job, applications and their pipeline, notes, ratings, bulk reject, hired → employee,
the retention job, Settings → Recruitment, two notification types. Service-key auth in core and the
internal website API v1. The new app `apps/website`: careers list, job page with the application
form, confirmation, privacy notice, SEO, abuse defences, error tracking, CI, Docker image and the
fourth Coolify app. ALTCHA behind a switch (T21, only if owner question 8 says now).

**Out** (spec → Out of scope): applicant emails/SMS/WhatsApp and accounts; interview calendars;
extra documents; general applications; job-board syndication; salary ranges; virus scanning; the
rest of the website; a link from the employee profile and the CV in employee documents; recruitment
reports; feature flags.

## Design

- **Public portal pages** (careers list, job page with the form, confirmation, privacy notice, the
  closed / not-found / unavailable states) are a **new screen type on a new app**: they need **three
  mockups first** (CLAUDE.md rule 9 — AR + EN, phone + desktop). **Picked (owner, 2026-12-03): A1
  "Refined institutional"** — `design/mockups/careers-a1-institutional.html`: option A's layout (header
  with intro, search-and-filter card overlapping its edge, jobs as rows with an "Apply by / days left"
  column, a sticky side card on the job page, a reference ticket on the confirmation) in navy, warm
  off-white, a burgundy accent and fine gold lines; Spectral + Public Sans for English, Amiri + Noto
  Sans Arabic for Arabic; a line-drawn crest over a faint arch pattern (the crest is replaced by the
  school's own logo from the ERP's settings when it has one). The website gets **its own tokens**
  (light only), not the ERP's Campus palette. T17–T19 build this pick. The website takes the school's
  name and logo from the ERP.
- **ERP screens** (Recruitment → Jobs, the job page with its Applications tab, the application page,
  Settings → Recruitment) **follow the existing design system**: a server-paged `DataTable` list
  like Contracts, a record page with tabs and a History tab like the employee profile and the
  payroll run, dialogs like the contract decisions. The pipeline is **stage tabs over a table**, not
  a board: a kanban board would be a new layout and would need its own three mockups first (rule 9)
  — say so if the owner asks for one.

## Tasks

Classes per the `build-software` skill: `logic` (rules, permissions, data writes — unit + e2e + edge
cases), `ui` (screens with behaviour — component tests + smoke), `surface` (layout, config, copy —
smoke screenshots). Areas: **api** (`apps/api`), **shared** (`packages/shared`), **web**
(`apps/web`), **website** (`apps/website`), **ops** (deploy, Coolify, DNS, docs).

| # | Task | Class | Area | Depends on |
|---|---|---|---|---|
| **ERP backend** | | | | |
| T1 | **Foundation.** Module `recruitment` (api `modules/recruitment`, web `modules/recruitment`), placed above `hr` in `.dependency-cruiser.cjs` and the lint folder constants. Prisma: `recruitment_jobs`, `recruitment_job_questions`, `recruitment_applications`, `recruitment_application_answers`, `recruitment_application_notes`, `recruitment_application_ratings` (+ `search_text` / `search_compact` on jobs and applications; partial unique indexes `(job_id, email_norm)` and `(job_id, phone_norm)` where `deleted_at IS NULL`; unique `employee_id`; `APP-0001` from a `counters` row, gapless like employee codes). Shared: `PERMISSION_MODULES` + the six keys and their EN/AR labels; starting-role grants by a migration joining `roles` on the key; `AUDIT_ACTIONS` + sentences; the two `NOTIFICATION_TYPES` + texts; settings keys and defaults; error codes; the zod schemas for the ERP endpoints | logic | api, shared | — |
| T2 | **Jobs.** Service + endpoints: create, edit (questions lock after the first application), publish, close, reopen, archive, delete draft, copy; pure `jobs.pure.ts` (allowed transitions; `acceptingOn(job, now)` on the school clock; publish checks; openings filled); list `GET /recruitment/jobs?status&stageId&departmentId&search&page&limit` with per-stage application counts; detail; scope through `scopeFor` on the job's stage | logic | api | T1 |
| T3 | **Deadline close job** `recruitment.jobs.close_due` (00:05, advisory lock): closes due jobs, one `recruitment.job.close` (System) each, sends `recruitment.job.closed_at_deadline`; resolved on reopen / archive | logic | api | T2 |
| T4 | **Intake.** `ApplicationIntakeService`: validate (shared zod), normalise email / phone, duplicate rule ("applied again"), answers against the job's questions, consent + notice version, `acceptingOn` re-checked under the job's row lock; CV checks — `detectDocumentType` learns .docx (ZIP directory read only: required parts, no `vbaProject.bin`, ≤ 1,000 entries, ≤ 50 MB declared), `.docx` in the files content types with `attachment`; folder `recruitment-cvs` registered by `RecruitmentFileAccess` (sensitive: `permission`, `canOpen` through the stored link and the job's scope, `onOpen` → `recruitment.application.cv_open`); file written before the transaction, removed on rollback; `recruitment.application.received` + the `recruitment_job` scope resolver | logic | api | T2 |
| T5 | **Pipeline.** Moves with `fromStage` under the row lock (pure transition table in `pipeline.pure.ts`; same-target no-op; 409 `APPLICATION_STAGE_CHANGED` / `APPLICATION_MOVE_NOT_ALLOWED`), reject (reason), withdraw, reopen (to the stage left), interview date/place (a changed date or place at Interview updates them; the same values are a no-op), bulk reject (≤ 200, all or nothing), notes (append-only), ratings (one per person), `OWN_APPLICATION`; list `GET /recruitment/jobs/:id/applications?stage&search&page&limit` with stage counts, detail with answers / notes / ratings / other applications by the same contact; resolves the "new application" item on leaving New; Activity search resolver (reference; name / email while not deleted); **Delete now** (`POST /recruitment/applications/:id/delete-now`, reason, also on an archived job — lead, T5 review); one's own application hidden from the audit log too. Note (T1 review): hiding one's own application compares the linked employee's email / phone with explicit null handling (`IS DISTINCT FROM`, or a `NOT NULL` guard) — a deleted application's email and phone are NULL, and a plain `<>` would drop it from every list | logic | api | T4 |
| T6 | **Hired → employee.** `GET /recruitment/applications/:id/employee-draft` (the pre-fill) and `POST /recruitment/applications/:id/employee` (the employee DTO): calls HR's exported `EmployeesService.create` inside the request transaction, links `employee_id`, `recruitment.application.employee_link`; needs `recruitment.applications.manage` + `hr.employees.create`; 409 `APPLICATION_ALREADY_LINKED`; Back to offer refused once linked | logic | api | T5 |
| T7 | **Retention + settings.** `recruitment.applications.purge` (03:15): due = decision day + N months (month-end clamp), per application its own transaction: clear (P) fields, delete answers / notes / ratings, `deleted_at`, resolve notifications, `recruitment.application.purge`; CV deleted after commit, `cv_pending_delete` retried next night and reported. **Orphan sweep** (T4 security review, lead 2026-12-03): the same run deletes files in `recruitment-cvs` that no application row points at (`cv_url`) and that are older than a grace period (24 h, so a submission still in flight is never touched) — what a crash between the CV write and the rollback can leave — reporting how many. (Delete now is built in T5; T7 reuses `ApplicationsRepository.purge` and retries its `cv_pending_delete` files.) `GET` / `PUT /recruitment/settings` (notice EN/AR with version bump, intro, retention, CAPTCHA) through `SettingsService.setValues` | logic | api | T5 |
| **Internal API and service key** | | | | |
| T8 | **Service-key auth (core).** `@ServiceKey('website')` decorator; the routes exist **only on a second HTTP listener** (`INTERNAL_PORT`: never routed by a proxy, never published; on the public listener every `/internal/*` path is the 404 of a route that doesn't exist, and the internal listener serves nothing else — lead, 2026-12-03, after the security review); guards in order `ServiceKeyGuard` (internal listener, first, so T9's bucket trusts `X-Applicant-Ip` only behind the key) → `JwtAuthGuard` (skips these routes) → `RateLimitGuard` → `PublicServiceKeyGuard` (public listener: these routes 404, a `Service` key elsewhere the plain 401 `UNAUTHORIZED`, debug log only) → `PermissionGuard`; env `WEBSITE_SERVICE_KEY` / `WEBSITE_SERVICE_KEY_NEXT` (≥ 32 bytes, ≥ 16 different characters, next ≠ current, needs `INTERNAL_PORT`; unset → `/internal/*` 404); SHA-256 + `timingSafeEqual`; private socket peer and no-forwarding-header check; one 401 `SERVICE_KEY_INVALID` (internal listener only); the permission and audit declaration scans accept `@ServiceKey` (and fail on it combined with another declaration, outside its prefix, or as an unaudited write); audit actor kind `service` (column `actor_kind`, label "Careers website" / "موقع الوظائف"). The `website` rate-limit bucket moved to T9 | logic | api, shared | T1 |
| T9 | **Internal website API v1** (`modules/recruitment/website-api/`): `GET /internal/website/v1/school`, `/school/logo`, `/jobs`, `/jobs/:publicId`, `POST /jobs/:publicId/applications` (multipart, streamed, 5 MB + 64 KB cap) through the intake service; contract zod in `packages/shared/src/recruitment/website-api.ts`; `website-api.e2e-spec.ts` asserts each answer's exact keys (nothing internal); **and the `website` rate-limit bucket (moved from T8) — required, T9 doesn't ship without it**: in `common/rate-limit`, on every `@ServiceKey` route, counted by the applicant IP the website passes in `X-Applicant-Ip` (trusted only because `ServiceKeyGuard` has passed the key before `RateLimitGuard` runs) at twice `recruitment.limits.perIpPerHour` (120 / hour by default), plus 600 stored applications / hour in total (a non-201 gives its place back) and 600 reads / min per applicant, env defaults like the other buckets; its e2e covers E51 | logic | api, shared | T4, T8 |
| **ERP screens** | | | | |
| T10 | **Jobs list and job form.** Recruitment → Jobs (`/recruitment/jobs`, server-paged, search, status / stage / department filters, Clear filters); New / Edit job page (both titles, department, stage, job title, employment type, openings, deadline, descriptions with a "how bullets work" hint, questions editor with the lock state); job actions with confirm dialogs (publish, close, reopen with a deadline field, archive, delete draft, copy); an action that can't run yet is disabled with its reason (the list's `publishable` / `publishMissing` / `hiredWithoutEmployee`, added to `JobListItem` here). **Moved out (PR #374, 2026-12-03):** Archive's "Reject the remaining N" → T11 (needs T5's bulk reject); **Copy link** → T20 (sets the website's public address the ERP builds it from) + T11 (the button on the job page) | ui | web, api | T2 |
| T11 | **Applications.** Job page (`/recruitment/jobs/[id]`: header + status pill + actions; tabs Applications · Details · History); Applications tab (stage tabs with counts, table, search, select + bulk reject dialog); application page (`/recruitment/applications/[id]`: details, Open CV, answers, notes, ratings, stage actions per the spec's table, interview fields, other applications, History tab, the deleted view); 409 handling (reload notice); **from T10:** Archive's "Reject the remaining N" path (the bulk reject dialog, reason "position filled", then archive) on a Closed job with applications in progress, and **Copy link** on the job page (each language's public address, once T20 sets the website's address) | ui | web | T5, T10 |
| T12 | **Create employee record.** The button on a hired application, the Add employee form opened in "from application" mode (pre-filled, submits to T6's endpoint), the hire-date hint, the linked-employee line | ui | web | T6, T11 |
| T13 | **Settings → Recruitment.** Notice EN/AR (with "saving makes a new version"), intro EN/AR, retention months, CAPTCHA switch; read-only for view-only; the notification types appear in Settings → Notifications and My account | ui | web | T7 |
| T14 | **Menu, skeletons, copy.** Recruitment under HR in the sidebar (`recruitment.jobs.view` (the link opens the jobs list)), each new route's `loading.tsx` registered in `e2e/support/skeletons.ts`, EN/AR copy review, `SCREENS` ids for notification links | surface | web | T10–T13 |
| **apps/website setup** | | | | |
| T15 | **Scaffold `apps/website`.** Next 16 app router, `src/app/[locale]`, `modules/` + `shared/` + `lib/` (ARCHITECTURE → Public website), i18n with identical `en` / `ar` keys and plural forms, logical RTL classes, A1's own tokens (light only; not the ERP's Campus palette); lint (boundaries, i18next rule), depcruise, turbo tasks; `deploy/docker/Dockerfile.website` (standalone output, no source); CI: `changes` filter, lint / typecheck / unit in `checks`, a website smoke leg | surface | website, ops | — |
| T16 | **ERP client, headers, errors.** `lib/erp/erp.ts` (`server-only`; the key; `ERP_INTERNAL_URL`; 60 s data cache with tags for GETs, `no-store` for POST; validates every answer with the shared zod; timeouts; maps errors to codes); security headers (nonce CSP with `connect-src 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, no third-party origin; `nosniff`, `Referrer-Policy`, `Permissions-Policy`; HSTS); error tracking per `docs/ERROR_TRACKING.md` (its own DSN, the shared scrubber, the tunnel through its own origin, a debug page only with `ERROR_TEST_ROUTES=1`); `/health` and `/health/erp`; a guard test that no file outside `lib/erp/erp.ts` reads the key or calls the ERP | logic | website | T9, T15 |
| **Careers pages** | | | | |
| T17 | **Careers list and job page** (the picked mockup): header with the school's name and logo, intro, open jobs (paged), job page with description / requirements (plain-text renderer: paragraphs and "- " bullets, as React text), openings, deadline, "closed" state; SEO: `JobPosting` JSON-LD, `hreflang`, canonicals from `PUBLIC_BASE_URL`, `sitemap.xml`, `robots.txt`, `noindex` on closed pages and on dev / testing (`WEBSITE_NOINDEX`) | ui | website | T16, mockups |
| T18 | **Application form and submission.** Fields, questions, consent with the notice link, CV picker with client checks; form token (`GET /careers/api/form-token`, HMAC, `no-store`); honeypot; time check; rate limits (in memory, sliding windows, per IP from `CF-Connecting-IP` only behind Cloudflare; per IP and per IP + email from the school profile's settings, 60 and 3; global); the apply route handler (same-origin, `Content-Length` cap before reading, forwards to the ERP with `X-Applicant-Ip`); the confirmation page; every failure of spec F2 with the typed answers kept. **From T16's follow-ups:** build on `modules/careers/apply/submission.ts` in its order — `checkDeclaredLength`, the limiter's `peek`, `takeUploadSlot` (released in a `finally`), `readApplicationBody` (60 s), the form's checks, `sendApplication` — with a UUID submission id made once per form submit and kept for its retries (`Idempotency-Key`, G-26); counts settle by G-25 | logic | website | T17 |
| T19 | **Privacy notice page and error pages** (404 / job gone, 429, 503 "careers unavailable", global error), the language switch keeping the path, `/` → `/<default>/careers`. **Known from T16:** a first start with the ERP down (no school profile ever fetched) gives a 500 today — the page throws `ErpError` (`ERP_UNAVAILABLE`, also `stale` past the age limits); T19's 503 page must catch it | surface | website | T17 |
| T20 | **Deployment.** Coolify: the website as the fourth app in dev, testing and prod, on the environment's Docker network with its API; Traefik: the API's public router excludes `/internal/*`; DNS `careers.<school-domain>` (prod), `website-dev.erp.…` / `website-testing.erp.…` (existing wildcard) with basic auth; Cloudflare: proxied, static files only; env and secrets named in `docs/SERVER.md`; the website's port never published (reached only through Traefik) and `TRUST_PROXY=1` on it; one real browser error report on dev through the tunnel (`docs/ERROR_TRACKING.md`); the key issuance and rotation runbook; the later move (`careers.` → 301 → `<school-domain>`, same paths); uptime monitor on `/health/erp`; **from T10:** the website's public address given to the ERP web app too (one env value per environment, read on the server), which T11's Copy link builds `/<lang>/careers/<publicId>-<slug>` from — hidden while unset | surface | ops | T15, T16 |
| T21 | **CAPTCHA (optional, owner question 8).** ALTCHA challenge issue / verify in the website's server (its own HMAC key), the widget on the form when `captcha.enabled`; off by default | logic | website | T18 |
| T22 | **Demo script and dry run.** Add recruitment to `docs/demo/DEMO_SCRIPT.md` (post a job, apply on the website, shortlist, hire, create the employee), seed one open job with fake applications; dry run AR → EN → phone (CLAUDE.md rule 8) | surface | ops, api | T12, T18 |

Order: T1 → (T2, T8, T15 in parallel) → T3, T4 → T5, T9, T16 → T6, T7, T10 → T11, T17 → T12,
T13, T18 → T14, T19, T20 → T21 (if asked), T22. Mockups gate T17–T19 only.

## Edge cases

For the `logic` tasks. Source: spec (S → its Edge cases n), §12, or the convention named.

| # | Task | Case | Expected | Source |
|---|---|---|---|---|
| E1 | T2 | Publish with a past deadline | 400 `JOB_DEADLINE_PASSED`, stays Draft | S, §12 |
| E2 | T2 | Publish with no description in either language | 400 `VALIDATION_FAILED` (`descriptionEn`/`Ar`) | S |
| E3 | T2 | Publish twice / close twice / reopen twice | Second: 200, no change, no entry | S (second click) |
| E4 | T2 | Reopen a deadline-closed job without changing the deadline | 400 `JOB_DEADLINE_PASSED`; with a new one ≥ today or none → Open | S3 |
| E5 | T2 | Archive with 2 in Interview | 409 `JOB_HAS_OPEN_APPLICATIONS` `params.count = 2` | S4 |
| E6 | T2 | Archive with a Hired application that has no employee record; then with only linked hires and Rejected | 409 `JOB_HAS_HIRES_WITHOUT_EMPLOYEE` `count = 1`; then Archived, and every write on it or its applications (note, rating, reopen, employee) → 409 `JOB_ARCHIVED` — except Delete now for a privacy request (T5) | S4, G-1 |
| E7 | T2 | Edit or reopen an archived job | 409 `JOB_ARCHIVED` | S |
| E8 | T2 | Delete an Open job / a Closed job | 409 (only drafts) | S |
| E9 | T2 | Add a question after the first application; fix a label | 409 `JOB_QUESTIONS_LOCKED`; label fix saved | S7 |
| E10 | T2 | Stage head (Primary) lists jobs; one who also teaches in KG | Primary's jobs only, a no-stage job hidden, opening KG's → 404; the second sees Primary's and KG's | S10, §2 scopes, G-21 |
| E10b | T2 | Copy an Open job with a deadline; copy an Archived one | Drafts with every field but the deadline, no applications | G-17 |
| E10c | T2 | Pick a hidden stage on a new job; a job keeping a stage hidden since; delete a stage a job uses | 400; kept and saved; refused (in use) | G-20 |
| E11 | T2 | Job moved KG → Primary | Visibility of the job and its applications follows the new stage | S11 |
| E12 | T3 | Deadline 14 Jan; job runs 15 Jan 00:05 | Closed, how = deadline, closed at = 14 Jan 23:59:59.999 Cairo (also what the website saw from 00:00), one entry (System), notification counting every application still in progress | S F5, G-11, G-16 |
| E13 | T3 | The job didn't run on 15 Jan (server down), runs 16 Jan | Still closes it (due = yesterday **or earlier**); one entry | S F6 pattern |
| E14 | T3 | Job closed by hand on 13 Jan, deadline 14 Jan | Not touched by the job; no notification | S |
| E15 | T4 | Submit at 23:59:58 Cairo on the deadline / at 00:00:01 | Accepted / 409 `JOB_CLOSED` | S1 |
| E16 | T4 | Duplicate by email (different phone); by phone written `+20 100…` vs `0100…` (different email) | 201 byte-identical to a new application's, nothing new, "applied again" +1 on the first, entry `applied_again`; retention clock unchanged | S5, G-8, G-9, G-10 |
| E16b | T4 | Duplicate to a closed job; duplicate with a bad CV | 409 `JOB_CLOSED`; 400 `INVALID_FILE_TYPE` (checks before the duplicate) | G-9 |
| E17 | T4 | Duplicate of a deleted application | A new application | S5 |
| E18 | T4 | Two identical submissions at the same moment | One application; the other is "applied again" (unique index + retry as duplicate), never 500 | S5 |
| E19 | T4 | Renamed .exe as .pdf; .docm as .docx; ZIP bomb; 6 MB PDF | 400 `INVALID_FILE_TYPE` ×3; 413 `FILE_TOO_LARGE` | S9 |
| E20 | T4 | The transaction fails after the CV was written | File removed (`onRollback`); no orphan | S (submit) |
| E21 | T4 | Required question unanswered; answer to another job's question; text for yes/no | 400 `VALIDATION_FAILED` | S8 |
| E22 | T4 | `consent` missing; notice version stale | 400 `VALIDATION_FAILED`; 400 `PRIVACY_NOTICE_CHANGED` | S26 |
| E23 | T4 | A CV opened by a stage head of another stage / signed out / the applicant (staff) themselves | 404 / 401 / 404; opened by HR → one `cv_open` entry | S (CVs), G-6 |
| E23b | T4 | CV of exactly 5,242,880 bytes; 5,242,881 | Accepted; 413 | G-12 |
| E24 | T5 | Double click Shortlist | One move, one entry; second 200 no-op | S (second click) |
| E25 | T5 | Shortlist vs reject at once by two users | One wins; other 409 `APPLICATION_STAGE_CHANGED` naming who | S12 |
| E26 | T5 | New → Offer directly | 409 `APPLICATION_MOVE_NOT_ALLOWED` | S (stages table) |
| E27 | T5 | Bulk reject of 50 with one just hired; with one just rejected by someone else | 409 `APPLICATIONS_NOT_REJECTABLE` `data: ['APP-0007']`, none rejected; the rejected one skipped, 49 rejected | S13, G-5 |
| E28 | T5 | Bulk reject of 201; the same 199 sent twice; a selection holding one's own application | 400 `SELECTION_TOO_LARGE` ("narrow the selection"); second send all no-ops, no entries; 409 `OWN_APPLICATION`, none rejected | G-5 |
| E28b | T5 | Reject with reason "other" and no note | 400 `VALIDATION_FAILED` (`note`) | G-7 |
| E29 | T5 | Reopen a rejected application; a deleted one; on an archived job | Back to the stage it left with decided at cleared; 409; 409 | S, §12, G-8 |
| E30 | T5 | One's own application (linked employee's phone): open it, list it, move it; its "new application" notification; a user with no linked employee | 404, absent, 409 `OWN_APPLICATION`; not sent to them; never matched | S20, G-3, G-6 |
| E30b | T5 | A group of new applications read at 12:00, another arrives at 15:00 the same day | A new notification for that reader | G-4 |
| E31 | T5 | Rating twice by the same person | One rating, updated; average recomputed | S |
| E32 | T5 | The "new application" notification when it's shortlisted | Item resolved "done" with the mover's name; group count drops | S (notifications) |
| E33 | T6 | Create employee twice | Second 409 `APPLICATION_ALREADY_LINKED`; one employee | S |
| E34 | T6 | Employee DTO invalid (national ID taken; hire date in the future) | HR's usual 400/409; nothing linked; no entries | S15, §3 |
| E35 | T6 | Back to offer after linking | 409 `APPLICATION_HAS_EMPLOYEE` | S14 |
| E36 | T6 | HR officer without `hr.employees.create` (role edited) | 403; button hidden | S, §2 |
| E37 | T7 | Rejected 5 Feb 2027, N 6 | Deleted by the 03:15 run on 5 Aug 2027; not on 4 Aug | S16 |
| E38 | T7 | Rejected 31 Aug 2027, N 6 | Deleted by the 03:15 run on 29 Feb 2028 | S16, §3 clamp, G-14 |
| E39 | T7 | Reopened before due, rejected again later; "applied again" while rejected | Clock from the latest rejection; unchanged | S17, G-8 |
| E40 | T7 | N changed 6 → 3 | Next night deletes all now past 3 months; notice shows 3 and its version goes up | S18, G-13 |
| E40b | T5 | Delete now with "other" and no note; with "applicant's request" | 400; deleted, reason on the deleted line and in the entry | G-23 |
| E41 | T7 | Hired and in-progress applications past N | Never deleted | S |
| E42 | T7 | CV delete fails | Record cleared, file marked, retried next night, reported once per night | S19 |
| E43 | T7 | Job run twice the same night (two containers) | Advisory lock: one runs; the other `skipped` | ARCHITECTURE → Scheduled jobs |
| E44 | T8 | Key unset on the API | `/internal/*` → 404 | S21 |
| E45 | T8 | Wrong key; right key with `X-Forwarded-For` from Traefik; right key from a public peer | 401 `SERVICE_KEY_INVALID` each, cause logged, key never logged | S22 |
| E46 | T8 | During rotation: current and next keys | Both 200; after step 3 the old → 401 | S (rotation) |
| E47 | T8 | Session cookie on `/internal/…`; key on `/hr/employees` | 401 both | S23 |
| E48 | T8 | A controller with `@ServiceKey` and `@Permission` | Scan fails CI | S |
| E49 | T9 | Draft / archived / unknown / closed 31 days ago job by public id | 404 `JOB_NOT_FOUND` (same body) | S (contract) |
| E50 | T9 | Answer keys | Exactly the contract's; no notes, counts, ids, creator | S (never exposed) |
| E51 | T9 | 600 stored applications (answered 201) in an hour through the website | 601st → 429 with seconds (the `website` bucket, built in T9); refused or invalid submissions never use up the total (lead, 2026-12-03) | S (Abuse) |
| E52 | T16 | ERP down / slow (> 8 s) | Pages: "careers unavailable" 503; submit: "couldn't send", answers kept; reported with codes only | S F2 |
| E53 | T16 | The ERP answers a shape the contract doesn't allow | Treated as unavailable; reported | S |
| E54 | T18 | Honeypot filled; sent after 1 s | Confirmation; nothing sent to the ERP | S24 |
| E55 | T18 | Token at 2,999 ms / 3,000 ms; at 7,200 s / 7,201 s; tampered | Bot / sent; sent / expired; expired — "Form expired", answers kept, fresh token | S, G-12 |
| E56 | T18 | 61st submission within a sliding hour from one IP; 4th with the same email; the setting changed to 80 | 429 page; 429; the 61st sent | S (Abuse), G-22 |
| E57 | T18 | `Content-Length` 7 MB | 413 before the body is read | S |
| E58 | T18 | Cross-origin POST to the apply route | 403 | S |
| E59 | T18 | 409 `JOB_CLOSED` from the ERP | "Stopped accepting" with a link to open jobs | S2 |
| E60 | T21 | CAPTCHA on, missing or wrong solution | Refused with "Please complete the check"; nothing sent | S (Abuse) |

## Time walk

One job, **Maths teacher** (Primary, 1 opening, deadline **Thu 14 Jan 2027**), and its applications
A (Sara), B (Omar), C (Sara again). "Today" moves; each step is a test with that fixed date and time
(Cairo). 2027 isn't a leap year; 2028 is.

| Today | Event | Shown as current | Actions shown (HR / website) | Second click |
|---|---|---|---|---|
| Mon 4 Jan 2027 | HR creates the draft | Jobs list: Draft | Edit · Publish · Delete · Copy / website: nothing (404 on its public id) | Save twice → second is an edit with no change, no entry |
| Tue 5 Jan | Publish | Open, "Accepting until 14 Jan" | Edit · Close · Copy link / website lists it within 60 s | Publish again → 200 no-op |
| Sun 10 Jan | A applies (Sara) | Applications: New 1; bell "New application for Maths teacher" | Shortlist · Reject · Withdrawn | — |
| Thu 14 Jan 23:58 | B applies (Omar) | New 2; the bell's group for 14 Jan | — | — |
| Thu 14 Jan 23:59:59.6 → Fri 15 Jan 00:00:01 | Someone submits | — | website: "stopped accepting" (ERP 409 `JOB_CLOSED`, before the job runs); the job page already reports `closedAt` = 14 Jan 23:59:59.999 | — |
| Fri 15 Jan 00:05 | `close_due` | Closed (at the deadline), closed at = 14 Jan 23:59:59.999; bell "closed at its deadline — 2 applications still in progress" | Reopen · Archive (refused: 2 in progress) · Edit / website: job page "no longer accepting", `noindex`; gone from list and sitemap | Job run again → nothing due |
| Fri 15 Jan 10:00 | HR shortlists A, closed job | A Shortlisted; A's bell item done | Interview · Reject · Withdrawn · Back to new | Shortlist again → 200 no-op |
| Wed 20 Jan | HR reopens with deadline 31 Jan | Open until 31 Jan; the deadline notification resolved | Close · Copy link / website lists it again within 60 s | Reopen again → no-op; reopen with 14 Jan → 400 |
| Mon 25 Jan | C: Sara again, same email, new phone | A shows "Applied again 25 Jan"; no C; no bell | website: the normal confirmation | — |
| Sun 31 Jan (last day of the month) | Still accepting all day | Open | Apply works until 23:59:59 | — |
| Mon 1 Feb 00:05 | `close_due` again | Closed (deadline) | as on 15 Jan | — |
| Wed 3 Feb | A → Interview (3 Feb 10:00, room 12) | A Interview | Make offer · Reject · Withdrawn · Back to shortlisted | — |
| Fri 5 Feb | B bulk-rejected ("remaining 1", reason: position filled) | B Rejected, decided at 5 Feb; retention due 5 Aug 2027 | Reopen · Delete now | Bulk reject sent again → B skipped as a no-op, nothing written |
| Wed 10 Feb | A → Offer | A Offer | Mark hired · Withdrawn · Reject · Back to interview | — |
| Mon 15 Feb | A → Hired | "All 1 openings are filled — Close job" (already closed: hint hidden); A "Hired — employee record not created yet" | Create employee record (always shown) · Back to offer; Archive refused: 1 hire without employee record | Mark hired again → no-op |
| Sun 28 Feb (day before the 1st) | Nothing | Same | Create employee record with hire date 1 Mar → refused (future) | — |
| Mon 1 Mar | HR creates the employee (hire 1 Mar) | A links to EMP-0123; Back to offer gone | Archive allowed now (all decided, every hire linked) | Save again → 409 already linked |
| Mon 1 Mar | Archive | Archived, read-only (no notes, ratings or reopen; Delete now still works for a privacy request); website 404 | Copy as new draft (no deadline, no applications) | Archive again → no-op |
| Wed 4 Aug | Purge run 03:15 | B still Rejected (due 5 Aug) | — | — |
| Thu 5 Aug 03:15 | Purge | B "deleted under the retention rule on 5 Aug 2027": reference, stage reached (New), outcome, dates; no name, CV, notes | none | Run again → B already deleted, nothing |
| (variant) Tue 31 Aug 2027 | Another application rejected | Due 29 Feb 2028 (leap clamp): deleted by the 03:15 run on 29 Feb 2028 | Reopen until then | — |
| (variant) Sat 27 Feb 2027, before the archive | B reopened | B back to New, decided at cleared, clock stopped; Archive refused again (1 in progress) | Shortlist… | Reopen again → no-op |

## Blind scenarios

**Written** (35 scenarios, 2026-12-03; 23 gaps answered by the lead — spec → "Answers to the blind
scenarios' gaps"). **Required** (business rules: deadlines, duplicates, pipeline, retention, permissions). A separate
**blind agent** — which reads only the spec, §12 and the business docs it cites, never the code —
writes numbered Given / When / Then scenarios with real dates and people into
**`docs/specs/2026-12-03-recruitment-scenarios.md`**, after the owner approves the spec and before
T2's PR. Every scenario becomes a test named after it (`S12 — two users act at once`); every
disagreement is reported as a bug, a misread or a spec gap (CONVENTIONS → Blind scenarios).

## Permissions and scope

| Key (new, module `recruitment`) | Scope applied to | Starting roles |
|---|---|---|
| `recruitment.jobs.view` | The job's stage (no stage → `all` only) | HR manager, HR officer, principal (all); stage head (own stage) |
| `recruitment.jobs.manage` | Same | HR manager, HR officer (all) |
| `recruitment.applications.view` (incl. CVs) | The application's job's stage | HR manager, HR officer, principal (all); stage head (own stage) |
| `recruitment.applications.review` | Same | HR manager, HR officer, principal (all); stage head (own stage) |
| `recruitment.applications.manage` | Same | HR manager, HR officer (all) |
| `recruitment.settings.edit` | Whole school | HR manager |

- Existing key reused: `hr.employees.create` (with `…applications.manage`) to create the employee.
- `own_team` and `self` reach no job (jobs have no team or owner) → nothing.
- Every write checks the view key's scope too. Out of scope → 404, never 403 (existence not
  confirmed).
- The internal routes are `@ServiceKey('website')`, not permissions.
- A non-admin can give these keys only within their own reach (§2 "nobody gives more than they
  hold"); none is in `PAY_AND_PENALTY_KEYS` (none touches pay).

## Audit

Every write endpoint and its action (spec → Audit). All `@Audited(...)` unless noted.

| Endpoint | Action |
|---|---|
| `POST /recruitment/jobs` | `recruitment.job.create` |
| `PATCH /recruitment/jobs/:id` | `recruitment.job.update` |
| `DELETE /recruitment/jobs/:id` | `recruitment.job.delete` |
| `POST /recruitment/jobs/:id/copy` | `recruitment.job.copy` |
| `POST /recruitment/jobs/:id/publish` · `/close` · `/reopen` · `/archive` | `recruitment.job.publish` · `close` · `reopen` · `archive` |
| job `recruitment.jobs.close_due` | `recruitment.job.close` (System, in `afterCommit.inTransaction`) |
| `POST /recruitment/applications/:id/move` | `recruitment.application.move` |
| `POST /recruitment/applications/:id/reject` · `/withdraw` · `/reopen` | `recruitment.application.reject` · `withdraw` · `reopen` |
| `POST /recruitment/jobs/:id/applications/reject` (bulk) | `recruitment.application.reject` (one entry per application) |
| `POST /recruitment/jobs/:id/applications/reject-remaining` (every one in progress, one transaction under the job lock; 409 `APPLICATIONS_COUNT_CHANGED` when the count isn't the one shown — T11 review, N2) | `recruitment.application.reject` (one entry per application) |
| `POST /recruitment/applications/:id/notes` | `recruitment.application.note_add` |
| `PUT /recruitment/applications/:id/rating` | `recruitment.application.rate` |
| `POST /recruitment/applications/:id/employee` | `recruitment.application.employee_link` (+ HR's own `hr.employee.create`) |
| `POST /recruitment/applications/:id/delete-now` | `recruitment.application.purge` |
| job `recruitment.applications.purge` | `recruitment.application.purge` (System) |
| `PUT /recruitment/settings` | `recruitment.settings.update` |
| `POST /internal/website/v1/jobs/:publicId/applications` | `recruitment.application.submit` or `recruitment.application.applied_again` (actor kind `service`, "website"); a refused submission (honeypot never reaches it; validation, closed, file) leaves none |
| `GET /files/recruitment-cvs/:name` (a read) | `recruitment.application.cv_open` via the folder's `onOpen` |

Application entries carry the **reference only** as their label; personal values are never in
`before` / `after` (notes and rejection notes as "added"). No `@NotAudited` in this feature.

## Notifications

- `recruitment.application.received` (category `reminder`, can be turned off): holders of
  `recruitment.applications.manage` covering the job; group = job + school day; dedupe
  `application:<id>`; resolved `done` when it leaves New, or by the purge. Sent in the submission's
  transaction.
- `recruitment.job.closed_at_deadline` (category `reminder`): holders of `recruitment.jobs.manage`
  covering the job; dedupe `job_closed:<jobId>:<closedAt>`; resolved on reopen or archive. Sent by
  T3's job in `afterCommit.inTransaction`.
- Params: job title `{ en, ar }` and counts only. Subject `recruitment_job`, scope resolver registered
  by recruitment. Push follows the in-app switch, as for every type.
- **Applicants: none in this version** — only the on-screen confirmation. Emails are Planned with
  email sending (an adapter in `NOTIFICATION_CHANNELS`, ARCHITECTURE → Notifications → Channels; the
  applicant is a new recipient kind, like the Planned parent `contact`).

## i18n / RTL

- ERP: `packages/shared/locales/<lang>/recruitment.json` (screens), plus keys in `permissions.json`,
  `audit.json`, `notifications.json`, `settings.json`, `errors.json` (every new code). Identical key
  sets; plural forms for "N applications", "N openings", "Reject N applications", "N new
  applications for {job}".
- Website: its own `en.json` / `ar.json` per module (identical keys, the same lint rule), `<html
  lang dir>` per locale, logical classes only, chevrons and the "back" arrow mirrored in RTL.
- A job text missing in the page's language is shown in the other with its own `lang` and `dir` on
  the block (an English description inside the Arabic page reads left to right).
- Typed text (titles, names, notes, the job title in notifications) is isolated with FSI / PDI when
  placed inside a sentence (the notifications rule).
- Arabic wording to check with the school (verbal-noun form for actions): «نشر الوظيفة»، «إغلاق
  الوظيفة»، «إعادة فتح الوظيفة»، «أرشفة الوظيفة»، «القائمة المختصرة»، «عرض عمل»، «تم التعيين»،
  «انسحب المتقدّم»، «إنشاء ملف الموظف»; the stage names; "Careers website" «موقع الوظائف».
- Dates: deadlines as the app prints a date in each language; the deadline note "Apply by Thursday
  14 January 2027" / «آخر موعد للتقديم الخميس 14 يناير 2027».

## Errors and monitoring

- **4xx refusals** (`CodedException`, EN/AR in `errors.json`): `JOB_NOT_FOUND` 404,
  `JOB_DEADLINE_PASSED` 400, `JOB_ARCHIVED` 409, `JOB_HAS_OPEN_APPLICATIONS` 409 (`count`),
  `JOB_HAS_HIRES_WITHOUT_EMPLOYEE` 409 (`count`), `SELECTION_TOO_LARGE` 400,
  `JOB_QUESTIONS_LOCKED` 409, `JOB_CLOSED` 409, `PRIVACY_NOTICE_CHANGED` 400,
  `APPLICATION_STAGE_CHANGED` 409 (`stage`, `by`), `APPLICATION_MOVE_NOT_ALLOWED` 409,
  `APPLICATIONS_NOT_REJECTABLE` 409 (`data`: references), `APPLICATION_ALREADY_LINKED` 409,
  `APPLICATION_HAS_EMPLOYEE` 409, `APPLICATION_DELETED` 409, `OWN_APPLICATION` 409,
  `SERVICE_KEY_INVALID` 401, and the existing `VALIDATION_FAILED`, `INVALID_FILE_TYPE`,
  `FILE_TOO_LARGE`, `TOO_MANY_REQUESTS`.
- **Background work** through `core/jobs` only: `recruitment.jobs.close_due` (00:05),
  `recruitment.applications.purge` (03:15). Failures in `job_runs` and GlitchTip; a CV that won't
  delete is `reportError`ed (never swallowed) and retried.
- **The website is a new runtime**: error tracking started the same way as `apps/web` (server
  `@sentry/node`, browser `@sentry/browser`, the shared scrubber, no default integrations, its own
  GlitchTip project and DSN, the browser tunnel through its own origin), a debug page only in an
  `ERROR_TEST_ROUTES=1` build, and the "GlitchTip down" CI leg. Reports carry codes and ids only —
  never form values (bodies are already dropped; the apply route never logs a field).
- **A new outside integration** (website → ERP): expected failures (401, 409, 429, timeouts) become
  codes on the website; a 401 is always reported (a key out of step is our bug).
- Uptime monitor on the website's `/health` and `/health/erp`.

## Screens and loading states

ERP (`apps/web`), each with its `loading.tsx` skeleton traced from the loaded page and listed in
`apps/web/e2e/support/skeletons.ts`:

- `/[locale]/recruitment/jobs` — list (server-paged, search, filters, Clear filters).
- `/[locale]/recruitment/jobs/new`, `/[locale]/recruitment/jobs/[id]/edit` — the job form.
- `/[locale]/recruitment/jobs/[id]` (Applications tab, default), `/…/details`, `/…/history` — a
  `(job)` layout like the payroll run's.
- `/[locale]/recruitment/applications/[id]` and `/…/history`.
- `/[locale]/employees/new?fromApplication=<id>` — the existing form, pre-filled.
- Settings → Recruitment section (`SETTINGS_SECTION_ACCESS.recruitment = 'recruitment.jobs.view'`).

Lists are the server's (CONVENTIONS → Lists): jobs and applications page, search
(`searchWhere`), filter and count stages in the API; the stage tabs' counts come with the page.

Website (`apps/website`), each with a `loading.tsx` (a calm skeleton; the website gets its own
skeleton shape check in its smoke suite): `/[locale]/careers`, `/[locale]/careers/[job]`,
`/[locale]/careers/[job]/thanks`, `/[locale]/privacy` (T19; `/[locale]/careers/privacy` redirects there), plus `not-found`, `error`,
`global-error`.

## Tests

Where they run: CONVENTIONS → Where tests run (on the owner's machine the API e2e and smoke run on
GitHub CI only).

- **logic (T1–T9, T16, T18, T21):** unit tests for the pure parts (`jobs.pure.ts`,
  `pipeline.pure.ts`, retention due dates with the month-end clamp, document detection with real
  PDF / DOCX / DOCM / renamed / ZIP-bomb fixtures, the service-key compare, the form token, the
  rate limiter, the plain-text renderer); API e2e per endpoint (`recruitment-jobs`,
  `recruitment-applications`, `recruitment-hire`, `recruitment-retention`, `website-api`,
  `service-key`) covering every edge case E1–E51 with fixed dates, cross-scope id tests (a stage
  head on another stage's job and application → 404), the audit entries (action, record =
  reference, actor, no personal field) and a rolled-back change leaving none; the declaration
  scans updated for `@ServiceKey`; the file-folder guard for `recruitment-cvs`.
- **Time walk:** one e2e spec walking the table above with the clock fixed per step.
- **Blind scenarios:** every scenario in `docs/specs/2026-12-03-recruitment-scenarios.md` as a test
  named after it.
- **ui (T10–T13, T17):** component tests for the behaviour (the questions lock, the reopen dialog's
  deadline check, bulk-reject selection, the 409 reload notice, the pre-fill's name-by-script); ERP
  smoke specs: post a job, see an application arrive, shortlist → hire → create the employee,
  Settings → Recruitment, AR and EN, phone width.
- **Website smoke** (new CI leg, against the API with a test service key and a seeded open job):
  list → job → apply with a PDF → thanks; the honeypot; a closed job; Arabic RTL; no CSP violation,
  no console error, no third-party request; `JobPosting` JSON-LD present and valid on an open job
  and absent on a closed one; the smoke leg rerun with GlitchTip down.
- **surface (T14, T15, T19, T20, T22):** the smoke screenshots; T20 checked on dev (the website
  reaches the API over the network; `/internal/*` from outside → 404).

## Review

- An **independent cold review** of each `logic` PR before merge (CONVENTIONS → Review): a fresh
  agent reads this plan and the diff, read-only, and reports by severity — access control (scopes,
  CVs, the service key, the internal routes' reachability), privacy (nothing personal in audit,
  notifications or error reports; the purge), abuse defences, business rules against §12.
- **Security-focused review** of T8, T9, T16 and T18 together before the website goes live
  (the first public surface besides sign-in).
- The business-alignment reviewer after each `logic` task and before the release.
- Approvals: the owner approves this spec and plan first; Claude merges into `dev` per CLAUDE.md
  rule 5. `core/`, `common/`, `packages/` and the schema changes are lead-reviewed (CODEOWNERS).
- Before the release that ships it: a demo dry run including recruitment (T22, rule 8).

## Log entry

Recruitment (module 15) spec and plan drafted: HR posts jobs and works applications in the ERP; the
careers portal is the first part of a new `apps/website` that reaches the ERP only over the server's
internal network with a service key (no public ERP endpoint). GUESS defaults: deadline = last day,
one application per job per email/phone, pipeline new → shortlisted → interview → offer → hired /
rejected / withdrawn, hired → pre-filled employee (optional), rejected/withdrawn deleted after 6
months. Open: the owner's 8 questions, the school's HR questions, the public pages' mockups.
