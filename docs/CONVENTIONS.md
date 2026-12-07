# Conventions — branches, PRs, reviews, releases

These build on the `build-software` skill's flow. The two places we differ from it are marked
**(team rule)** and are also in `CLAUDE.md`.

Every rule, and what enforces it (CI, a GitHub setting, review, or nothing yet): `docs/RULES.md`.

## Ownership

| Area | Paths | Review by |
|---|---|---|
| Shared code | `apps/api/src/core/`, `common/`, `config/`, `database/`, `prisma/`, `apps/web/src/core/`, `shared/`, `lib/`, `packages/`, `deploy/`, `.github/`, `docker-compose.yml`, root `package.json` | Abdallah (enforced by `CODEOWNERS`) |
| Module code | `apps/api/src/modules/*`, `apps/web/src/modules/*`, their route pages | One other developer |

Grey areas:

- A module adding **its own new table** → module review, plus a look from Abdallah (schema).
- A module **changing another module's** service → shared-code review.
- **Adding a dependency** → Abdallah reviews.

Into `dev`, a PR needs only green CI (see Branches); reviews are asked for, not enforced. **First
month or two: ask Abdallah to review every PR** while the patterns settle, and always for shared
code. Releases into `testing` and `production` always need Abdallah's approval.

## Claude Code setup (once per clone)

Everyone uses the same skills, so Claude follows the same rules for all of us.

Agents that build or fix something read `docs/agents/BRIEF.md` first: which of these rules bite
an agent, in what order, and what it must never touch. It points here rather than restating rules,
so a new rule goes in this file, not in the brief.

1. Open the repo in Claude Code and **trust the folder** when asked. That registers the
   `abdallah-hatem` skills marketplace from `.claude/settings.json`.
2. Install the skills for this project:
   ```bash
   claude plugin install abdallah-skills@abdallah-hatem --scope project
   ```
3. Start a new session (or run `/reload-plugins`). The skills then show up as `/abdallah-skills:<skill>`.
4. **The skills update themselves once a day** (owner, 2026-12-03), so everyone runs the latest
   version. A `SessionStart` hook in `.claude/settings.json` runs `scripts/update-skills.sh` on the
   first session of each day (per clone): it refreshes the `abdallah-hatem` marketplace and updates
   the project-scoped plugin, and never blocks or fails a session (offline, no `claude` CLI: it says
   so and retries next session). When it updates, it says so; run `/reload-plugins` or start a new
   session to use the new version. To update right away:
   ```bash
   bash scripts/update-skills.sh --force
   ```

The repo's `CLAUDE.md` overrides the skills where they differ, and it reaches everyone through git.
Personal Claude settings and memory stay personal; anything the team must follow goes in `CLAUDE.md`.

## Branches

Code moves one way: **`dev` → `testing` → `production`**. Each branch deploys its own environment.

- `dev` — default branch, integration, auto-deploys to the **dev** environment.
- `testing` — release candidate, auto-deploys to the **testing** environment. Changed only by a
  PR from `dev`.
- `production` — what the schools run. Changed only by a release PR from `testing`.
- Work branches cut from `dev`: `feature/<name>`, `fix/<name>`, `chore/<name>`, `docs/<name>`,
  `refactor/<name>`. A `feature/` branch starts with its plan unless it's small (see Plans below).
- Commit messages: conventional (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).
- Branch protection (owner, 2026-11-17):

  | Branch | How code lands | Needs |
  |---|---|---|
  | your work branch | push freely (the pre-push hook runs `pnpm ci:local`) | — |
  | `dev` | a PR | **green CI**; no approval — the author merges when CI passes |
  | `testing`, `production` | a PR (`dev` → `testing`, `testing` → `production`) | **green CI and the owner's approval** |

  Nobody pushes straight to `dev`, `testing` or `production`, and they can't be force-pushed or
  deleted.
- **Guard (P11):** `pnpm pr:check` (`scripts/check-pr-rules.mjs`, in the required CI checks job)
  fails a PR into `testing` that isn't from this repository's `dev` (a fork's `dev` fails too), and
  one into `production` that isn't from this repository's `testing`. It also fails, rather than
  skipping, when it has nothing to compare with: on CI the checkout must be a merge commit (a PR's,
  or `dev`'s merge of one).

## Before opening a PR

**Local CI runs on every `git push`.** `pnpm install` sets up a pre-push hook that runs
`pnpm ci:local` — the exact checks CI runs (lint, typecheck, unit tests, module rules; ~1 minute,
faster when Turbo's cache hits). A failure stops the push and prints the error; full logs are in
`.ci-local/`. CI calls the same script, so passing locally means passing in CI. Before a PR that
touches the API, the database or a screen, also run `pnpm ci:local --full` (adds API e2e and the
smoke specs; needs Docker). Don't skip the hook with `--no-verify`; if it's wrong, fix the hook.
A machine that shouldn't run the unit tests (several agents at once heat it up) opts out with
`git config ci.skipUnitTests true` in its clone; CI still runs them on every PR.
GitHub also runs API e2e and the smoke specs (desktop-en and phone-ar shards) on every PR. A PR
whose own changes are all docs (`docs/`, `design/mockups/`, any `*.md`) passes those two in seconds
without running them; lint, typecheck, unit tests and module rules still run in full.
Into `dev`, a PR merges once its own four checks pass; it doesn't have to be up to date with `dev`
(owner, 2026-11-18). The full suite then runs again on `dev` after every merge; if that run fails,
fixing `dev` comes before anything else. `testing` and `production` still require an
up-to-date branch.

- [ ] **Your branch has the latest `dev` merged in** (owner, 2026-11-17): `git fetch origin && git
      merge origin/dev`, resolve conflicts, re-run the checks, then open the PR, so conflicts are
      solved on your branch. Later merges into `dev` don't make you update it again; `testing` and
      `production` still refuse a branch that is behind. `pnpm ci:local` warns when it is.
- [ ] A `feature/` branch? The PR body says `Plan: docs/plans/<file>.md` (every heading of
      `docs/plans/TEMPLATE.md`, merged or in this PR) or `Plan: not needed — <reason>`. A new module
      always has a plan (see Plans below).
- [ ] One task per PR, small — aim for under ~400 changed lines. Split big features.
- [ ] The push went through the local CI hook (and `pnpm ci:local --full` for API, DB or UI changes).
- [ ] Every new user-facing string exists in both `en` and `ar`.
- [ ] Schema changes include their migration. Never edit a migration that has been applied.
      **Guards:** `pnpm pr:check` fails when a migration folder `dev` already has was changed, removed
      or renamed (D24), and when two migrations share a timestamp, a folder isn't
      `<14 digits>_<name>`, or a new one isn't later than `dev`'s latest (D26). CI's API e2e job runs
      `prisma migrate diff --exit-code` after migrating ("Schema matches the migrations", D25): a
      schema change without its migration fails.
- [ ] **Numbers taken by parallel branches** (owner, 2026-12-03): after merging the latest `dev`,
      check that your new migration's timestamp folder and your `recent-changes` file's `NNN` are
      still unique and later than what `dev` already has. If another branch took the same one, rename
      **yours** to the next free one (a migration not yet merged anywhere may be renamed; one that is
      applied may not).
- [ ] No school name, school-specific rule or hardcoded setting in code.
- [ ] Nothing duplicated that already exists in `common/`, `shared/` or another module.
- [ ] Events sent only through `DomainEvents.publish` (after the commit); must-deliver ones (`MUST_DELIVER_EVENTS`) through the outbox; listeners idempotent; `docs/EVENTS.md` updated.
- [ ] Added/changed an event, listener or transaction boundary → `docs/EVENTS.md` updated in the
      same PR; the events-doc test (`apps/api/src/common/events/events-doc.spec.ts`) checks it.
- [ ] Every new endpoint declares who may use it: `@Permission('<key>')` (or, rarely,
  `@SignedIn()` / `@Public()`) — see Permissions below.
- [ ] Every new write endpoint (POST / PATCH / PUT / DELETE) is `@Audited('<action>')` and calls
  `audit.record()` for that action in its service, or is `@NotAudited('<reason>')` (see below).
- [ ] Every endpoint that takes an id of something one user may see and another may not has a test
      proving the other can't reach it, marked `// isolation: <METHOD /path>` (Review, item 5).
- [ ] `docs/BUSINESS_LOGIC.md` updated in the same PR if a business rule changed.
- [ ] A business change? Add **one new file** `docs/business/recent-changes/YYYY-MM-DD-NNN-<slug>.md`
      (never edit `00-recent-changes.md` or another PR's file). **Guard (P9):** `pnpm pr:check` fails a
      PR into `dev` that changes or removes a file there, or adds one not named
      `YYYY-MM-DD-NNN-<slug>.md` or with an `NNN` `dev` already has.
- [ ] **Don't edit `docs/BUILD_LOG.md`** in a feature or fix PR. Put a short "Log entry" section in the
      PR body instead; whoever merges the PR writes the build log from it (see The PR).
- [ ] UI changes: screenshots. New or visually changed screens: EN/AR × phone/desktop (light only).
- [ ] Changed a component → updated its skeleton in the same PR, and the skeleton spec passes
      (the `23-skeletons` smoke spec, on CI; owner, 2026-11-18). A new main block gets the same
      `data-skeleton-block` on both sides; a new screen with a skeleton is added to the spec
      (`docs/ARCHITECTURE.md` → Skeletons match their screens). A spec opens a screen at a fixed
      month that has data (`?month=` from the API), never at "this month", which is empty on the
      1st (CI 2026-12-01). Guard: lint `local/e2e-explicit-month` (a URL to `/penalties` or
      `/lateness` — in a `goto`, a `waitForURL` or any string — names a fixed `?month=`, followed
      through consts and helpers to where it starts; "today" there needs a disable with the real
      reason, e.g. the record must be dated today).
- [ ] Every table column whose cell isn't one line of text (a pill, badge, avatar, button, identity,
      two-line or icon-and-text cell) declares `skeleton:` in its loaded shape — the
      `column-skeletons` guard test fails otherwise — and table rows and list cards match their
      skeleton's height within ±2px in the skeleton spec (owner, 2026-11-25).
- [ ] Every clickable thing shows the pointer cursor, a disabled one `not-allowed`, and nothing else
      shows the pointer (2026-12-05): the base rule in each app's `globals.css` covers buttons, links,
      checkable/file inputs, selects, summaries, the clickable ARIA roles and labels around a
      checkable control; a label pointing at one with `for=`, or a `div`/`li`/`img`/component with
      its own `onClick`, sets `cursor-pointer` itself (or has a covered role, or a `// cursor:
      <reason>` comment). Guards: `pointer-cursor.guard.test.ts` in apps/web and apps/website, and
      the smoke specs' cursor check (`e2e/support/cursor.ts`, wired by `settleStreams()`: after
      every `goto`, and in the page whenever it settles — client navigations, dialogs, menus, rows
      loaded later).

## Plans: a feature starts with one, unless it's small (owner, 2026-12-02)

**A feature has a plan in `docs/plans/` before its code, and the plan holds everything we do for
it.** A feature is a new module, or new behaviour in an existing one: a new payment method, a change
to the payroll rules, a new screen. Writing it down first is what lets someone else — Tamer, an
agent, a reviewer — build or check the feature without the lead's private notes, and it is where the
questions get asked while they are still cheap. **A small feature needs no plan**; the author (a
developer or the author agent) decides, says so in the PR, and the independent review checks the call.

- **Start from `docs/plans/TEMPLATE.md`.** Copy it to `docs/plans/YYYY-MM-DD-<feature>-plan.md` (one
  plan per feature) and fill in every heading: Spec, Scope, Design, Tasks, Edge cases, Time walk,
  Blind scenarios, Permissions and scope, Audit, Notifications, i18n / RTL, Errors and monitoring,
  Screens and loading states, Tests, Review, Log entry. A heading that doesn't apply stays and says
  "not needed — <reason>", so it's clear it was thought about, not forgotten.
- **The plan comes first:** merged into `dev`, or in the same PR as the first code. In review the
  plan is read before the code (Review below).
- **Every PR from a `feature/` branch records the decision** in its body, on one line (the PR template
  has it):
  - `Plan: docs/plans/<file>.md` — the plan, on `dev` or in the PR; or
  - `Plan: not needed — <reason>` — why the feature is small.
- **When a feature is small** (guidance, not a mechanical rule): it follows existing screens and
  patterns, and adds no new business or money rule, no new role or permission, no new table and no
  new kind of record. For example: a new column on an existing list, a filter, a field that changes
  no calculation, copy. Anything touching money, business rules, permissions, the data model, or a
  new screen or flow needs a plan. **When unsure, write the plan.**
- **No plan and no `Plan:` line** for bug fixes (`fix/`), small changes (`chore/`), docs (`docs/`) and
  refactors (`refactor/`). A fix still comes with a test that fails without it.
- **A new module always has a plan** — a folder under `apps/api/src/modules/` or
  `apps/web/src/modules/` that `dev` doesn't have needs a plan whose file name contains the module's
  name, whatever the branch and whatever the `Plan:` line says.
- The rules the template asks about live here: Design changes, Audit log, Permissions, Errors,
  Lists, Review (the loading state and the independent review), and the two below.

`pnpm ci:local` (push hook and CI) runs `scripts/check-feature-plans.sh` (`pnpm plans:check`). On CI,
for a PR from a `feature/` branch, it reads the PR body and fails when there is no `Plan:` line,
when "not needed" has no reason, or when the named plan doesn't exist (on the base or in the change)
or — dated 2026-12-02 or later — misses a template heading or leaves one empty. Older plans are
grandfathered: they only need a Spec, Tasks and Edge cases. Locally there is no PR body, so the push
hook only warns. **Editing the PR body doesn't re-run CI: push again** (an empty commit is fine,
`git commit --allow-empty -m "chore: re-run checks"`); re-running the job reuses the old body. The
check doesn't judge the plan or whether the feature really is small; review does. Its tests are
`scripts/tests/check-feature-plans.test.mjs` (`pnpm test:scripts`, part of `pnpm test`).

### Blind scenarios: a second reader who never saw the code

For a feature with business or money rules, a **second agent writes test scenarios from the spec and
the business docs only — it never reads the code.** It writes numbered Given / When / Then scenarios
with worked numbers (the money to the piastre, the dates, who clicks what), in
`docs/specs/YYYY-MM-DD-<feature>-scenarios.md`; `docs/specs/2026-11-25-penalty-actions-scenarios.md`
is the example. Then:

- **Every scenario becomes a test named after it** (`S7 — % rounding on x.xx5`), so a reader can go
  from the scenario to its test and back.
- **Every disagreement between a scenario and the code is reported** as one of three: a **bug** (the
  code is wrong — fix it, with that test), a **misread** (the scenario is wrong — say why), or a
  **spec gap** (the spec doesn't say — the owner decides, and the spec and business doc are updated).

Why: the author of the code and its tests reads the spec the way they built it, so their tests share
their misreadings. A reader who only has the spec finds the places where the spec and the code tell
different stories, before a school does — and working the numbers by hand catches the rounding and
the part-timer cases nobody thought to try.

### Time walk: the same record on different days

Specs, tests and reviews **walk each record through time, with "today" moving**: it is created, it is
decided early (approved or paid before its period), the next period starts, it ends, it is cancelled
or undone. Include the **boundary days**: the 1st, the last day of a month, and the day before each.
At each step ask: what is shown as current, which actions appear (and which must not), and what a
second click on the same button does.

Why: most of our bugs are not in the rule but in the calendar — a screen that is empty on the 1st, a
warning that stays until another button is pressed, an action offered on a record that has already
ended, a second click that does the work twice. A test written on one fixed day never sees them.
In the plan, the Time walk heading lists the steps and days; the tests cover them with a fixed date
per step (never "this month", which is empty on the 1st).

## Audit log: every write is an action

Every action that changes data or access is recorded in the audit log (§9, `docs/ARCHITECTURE.md` →
Transactions and the audit log). For a new write endpoint:

1. Pick its action key in `packages/shared/src/audit.ts` (`AUDIT_ACTIONS`). A new action: add the key
   (`<module>.<record>.<verb>`, e.g. `hr.employee.update`) with its module, entity type and kind,
   then its sentence under `actions.<key path>` in **both** `locales/en/audit.json` and
   `locales/ar/audit.json` (Arabic in the verbal-noun form, e.g. "تعديل بيانات الموظف {entity}"), and a
   label under `fields.` for any new field. The shared tests fail on a key without a sentence in either
   language, or a sentence without a key.
2. Put `@Audited('<action>')` on the controller handler. A handler whose one write is one of
   several actions, decided by the data, names them all — `@Audited('<action>', '<other>')` (the
   website's submission: a new application, or "applied again" for a duplicate); one must be recorded.
3. In the service, inside the handler's transaction, call
   `audit.record({ action, entity: { type, id, label }, before, after })` — the repositories it
   writes with must use `TransactionHost` (`txHost.tx`) so the change and the entry commit together.
   Call it on the no-change path too (it writes nothing then).
4. Tests: the entry exists with the right action, record, actor and changed fields; a rolled-back
   change leaves none. **Guard (A5):** `audit-coverage.spec.ts` (`apps/api/src/core/audit/`) fails
   CI when no API e2e spec asserts an action an `@Audited` handler names was recorded — the action
   string inside an `expect(…)` chain, an `…OrThrow` lookup, or a variable such a chain uses
   (`common/testing/audit-assertions.ts`); a mention elsewhere doesn't count.

A write that is deliberately not recorded (e.g. a token refresh) gets `@NotAudited('<why>')`. A
handler with neither fails the controller scan in CI.

**No placeholders left (T29, T31).** The temporary `@NotAudited('wired in T28')` /
`('wired in T29')` markers from the audit foundation are all wired; the scan test
(`audit-declarations.spec.ts`) fails on any `@NotAudited('wired in …')`. `@NotAudited` is only for
writes deliberately not recorded, with the real reason.

## Permissions: every endpoint declares who may use it

A new endpoint is **`@Permission('<key>')` + `@Audited('<action>')`** (the audit one for writes).
The API refuses anything undeclared (403) and CI fails on it (`docs/ARCHITECTURE.md` → Permissions).

1. Use an existing key from `packages/shared/src/permissions.ts` (`PERMISSIONS`) when one fits —
   viewing a list and its records share `<area>.view`.
2. A new key: add it under its module (`<module>.<area>.<action>`, e.g. `hr.leave.approve`), then its
   `label` and `description` under `keys.<key path>` in **both** `locales/en/permissions.json` and
   `locales/ar/permissions.json` (Arabic in the verbal-noun form, e.g. "اعتماد الإجازات"). The shared
   tests fail on a key without both.
3. Put `@Permission('<key>')` on the handler (several keys: all are required). Import it from the
   core front door: `import { Permission } from '../../../../core/permissions'`.
4. In the web app, hide the action from users who can't use it: `<Can permission="<key>">` or
   `useCan()`, and give a menu item its `anyOf`. This is only the view — the guard still decides.
5. `@SignedIn()` (any signed-in user) and `@Public()` (no session) are rare and reviewed: the scan
   lists them, so adding one changes a test.
6. A route our own website's server calls (never a browser) is `@ServiceKey('website')` instead of
   any of the three, under `/internal/website/v1/` and nowhere else, and its writes are
   `@Audited` (the actor is then the website). Such routes exist only on the internal listener
   (`INTERNAL_PORT`); on the public port they are 404. The scans fail on a misplaced one, on one combined
   with another declaration, and on an unaudited write (`docs/ARCHITECTURE.md` → Public website and
   the internal service API).

## Security: origins, uploads, limits (2026-11-22)

`docs/ARCHITECTURE.md` → Security has the whole picture. When you add:

- **A new external origin the browser loads from** (a script, font, image host, analytics, a map, a
  direct API call): add it to the right directive in `contentSecurityPolicy`
  (`apps/web/src/lib/security/security-headers.ts`) and its test, in the same PR — otherwise the browser
  blocks it and the smoke spec `34-security-headers` fails on the violation. Never add
  `'unsafe-inline'` to `script-src` or drop the nonce; a third-party script goes through
  `next/script`, which carries the nonce.
- **A new upload type**: its signature goes in `detectImageType` (or a sibling for non-images), its
  rules in `packages/shared` (`maxBytes`, `mimeTypes`), and a unit test with a real file and a
  renamed one. Never trust the name or the browser's type, and never serve an uploaded document
  type a browser runs (HTML, SVG): convert it, as SVG logos are converted to PNG.
- **A new upload folder**: its owning module registers it with `FileFolders.register(<FOLDER>, {
  owner, canOpen })` on start (as `HrFileAccess` does) — `canOpen` finds the record through the
  stored link and applies that record's view permission and scope; outside it the file is 404.
  A sensitive document folder (contracts, medical, legal, investigations) also sets `permission`
  and an `onOpen` that records the opening in the audit log. Storage refuses an unregistered folder
  and `file-folders.guard.spec.ts` fails CI on one.
- **An endpoint that signs in, changes a password, exports or uploads**: `@RateLimit('auth',
  subject)` — `subject` names the account the attempt is about (the email typed, the user, the
  target user) — or `@RateLimit('heavy')` (`common/rate-limit`), next to its `@Permission`. Never a
  low limit per IP alone: a whole school may share one IP (an office NAT, its own server); count by
  account or user, with only a high per-IP ceiling. New limits are env values with their defaults
  in `env.validation.ts`, `.env.example` and the Security table. **Guard (S11):**
  `rate-limit-coverage.spec.ts` (`apps/api/src/common/rate-limit/`) fails CI on a route without
  `@RateLimit` whose path names a sign-in or password, that is `@Public` in an auth controller (an
  OTP, a reset or a magic link added later included), that takes a file (a file interceptor or
  `@UploadedFile`), or that answers with a file — what it really returns, per the type checker (a
  service's `StreamableFile` too), a body building one, or a `Content-Disposition` header; sign-in and
  password routes must use the `auth` bucket. Its `NOT_EXPORTS` list (file reads that aren't
  exports) gives a reason per entry.

## Errors: bugs reach error tracking (owner, 2026-12-01)

Every new feature and module follows these; the how is in `docs/ERROR_TRACKING.md`.

- **Refusals vs bugs.** An expected refusal is a `CodedException` with a 4xx status (never reported).
  An unexpected failure is left to throw and answers 5xx (reported). Never answer a user's mistake
  with a 500, and never hide a bug behind a 4xx.
- **Don't swallow errors.** A `catch` that logs and carries on calls `reportError`
  (`common/error-tracking`) or re-throws. A catch-all that hides failures is a review finding.
  **Guard (D30):** the lint rule `local/no-swallowed-errors` (`apps/api/eslint-rules/`) fails a
  `catch`, `.catch(…)` or `.then(…, onRejected)` unless **every path** through it throws (or returns
  `Promise.reject`), or calls `reportError` / `reportRequestError` imported from
  `common/error-tracking` (or a function of the same file whose every path throws) — or it says why
  with a `// not reported: <reason>` comment inside it or on the line above (an expected miss, a
  best-effort cleanup, a failure collected and thrown later). `if (expected) return x; throw e;` needs
  that comment: it carries on for the expected case.
- **Background work runs through the job runner (`core/jobs`) or the outbox**, never a bare
  `setInterval`, a timer or a fire-and-forget promise, so its failures are recorded and reported.
  **Guard (D17):** API lint (`apps/api/eslint-rules/`, tests in
  `src/core/jobs/no-stray-background-work.rule.spec.ts`). The first three run on `src/` only,
  outside `core/jobs` and the specs; the last on every API `.ts` file:
  - `local/no-stray-timers` fails `setTimeout`, `setInterval`, `setImmediate`, `queueMicrotask` and
    `process.nextTick` — global, through `globalThis.` / `global.` (dotted or `['…']`), or
    destructured — and any import, re-export or `require` of `timers` / `timers/promises`. A timeout
    that only stops a wait and starts no work (a render or queue timeout) says so:
    `// eslint-disable-next-line local/no-stray-timers -- <reason>`;
  - `local/no-stray-scheduling` fails `@nestjs/schedule` (`@Cron`, `@Interval`, `@Timeout`,
    `SchedulerRegistry`), `cron`, `node-cron`, `node-schedule`, `bullmq` and `agenda`: register a job
    with `JobRunner`;
  - `local/no-detached-promise` (type-aware) fails a statement that discards a promise, even one
    `no-floating-promises` counts as handled (`work().catch(log);`,
    `Promise.resolve().then(work);`): await or return it. A chain a callback API can't return (a
    stream's `on('close', …)` settling an outer promise) says so with a reasoned disable.
  - `local/no-void-promise` (type-aware) runs on **every API `.ts` file** (`src`, `test`, `prisma`),
    as `no-floating-promises` does, and fails `void <promise>`, which `no-floating-promises` lets
    through: await it, or send deferred work through the job runner or the outbox. `void 0` and `void`
    on a non-promise are fine. Only the entry point's `void bootstrap()` carries a reasoned disable.
- **Error messages carry ids and codes, never names or values:** "employee <id>", not their name.
  Masking only catches national IDs, emails, phones and IBANs by pattern.
- **A new outside integration** (a fingerprint device, a bank file, email, SMS) wraps its expected
  failures in an error code and lets unexpected ones reach error tracking.
- **No new SDK integrations, tracing or performance monitoring** without the no-effect proof:
  identical headers, +0 bytes, crash behaviour unchanged, and the "GlitchTip down" CI legs green.
- **A new runtime** (a worker, a separate process) starts error tracking the same way and gets a
  debug kind on `/__debug/errors`.
- **Tooling never changes the app** (owner, 2026-12-01): anything around the app (monitoring,
  logging, analytics, tracing) leaves it behaving exactly the same with the tool off, on, or its
  server down: no change to a status code, a response, a layout, the bundle, or an existing test's
  expectation. Prove it: the full suites pass with the tool pointed at a dead address (the
  "GlitchTip down" CI legs do this for error tracking; a new tool adds its own).

## Website contract: v1 only grows (owner, 2026-12-05)

The careers website and the API ship independently (an older website image can meet a newer API
during a rollout, and a school may update one before the other), so the internal API's contract
(`packages/shared/src/recruitment/website-api.ts`) changes like this:

- **Within v1, additive changes only:** a new field (with a default the website can live without,
  e.g. `otherStages: []`), a new endpoint. The website drops keys it doesn't know: it reads every
  ERP answer through `readErpAnswer` (`apps/website/src/lib/erp/erp.ts`) with `websiteReadSchemas` —
  the contract's shapes with unknown keys stripped. A guard test
  (`apps/website/src/test/erp-contract.guard.test.ts`) checks each endpoint accepts an answer with
  an extra field at every level, and that no website code parses an answer another way.
- **Removing or renaming a field, changing its type or meaning, or tightening what's accepted needs
  `/v2`**, served beside v1 until no website reads v1.
- **The ERP stays strict about what it sends:** the strict schemas (`websiteJobDetailSchema`, …) are
  its output check in the API's specs, so nothing internal slips into an answer. A new field goes
  into the factory (`contractSchemas`) once, and both variants get it.

## Lists: the server pages, searches, filters, sorts and totals (owner, 2026-11-21)

**No list is paged, filtered, sorted or searched in the browser — anywhere.** Every table, card
list and picker over database records asks the API for one page: `page`, `limit`, `search`, its
filters and order are query parameters, the repository runs the query, and the screen shows exactly
the page it got. Figures over "all N" (a month's totals, a group's subtotals, a summary line) are
worked out by the API over the whole filtered set and sent with the page — never summed in the
browser from a fully loaded list.

- **Screens:** the search, filters and page live in the URL (`?q`/`?search`, `?page`, `?limit`,
  filters); typing is debounced; the list dims and the search box spins while the next page loads.
- **Pickers** (D38): a picker over records (employees, jobs, applicants, stages, users, people in
  the log…) searches on the server — typing asks the API, the browser never loads every record and
  filters it. Each shared picker (`SelectField` / `FilterSelect` / `Combobox`) states where its
  options come from, one or the other (`PickerSource` in `ui/combobox.tsx`, a type error otherwise):
  `server` (`useServerOptions`: the API answers each typed search, one page of 20, "Showing 20 of
  85" when it holds more, and the chosen record's name comes from the record or the API — `?ids=` /
  `?id=`), or a fixed `options` / `groups` list that the picker filters itself — only short **code**
  lists (an enum, months, static config). A bespoke picker (`EmployeePicker`, the activity person
  picker, `RoleChecklist`) asks the API the same way. **Guard:** lint `local/server-pickers`
  (type-aware) fails a component's `options` / `groups` — or a hand-made `server={{ options }}` —
  built from the API's record types (directly, through `const`s, `.map` / `.flatMap`, spreads,
  `[...map.values()]`, `useMemo` or a helper's arguments). A list that is bounded and fully loaded
  by design takes a reasoned `eslint-disable-next-line local/server-pickers -- <why>` on the line:
  today an employee's own stages in Record penalty (at most 21: the main stage plus up to 20) and
  the penalty actions in the violation editor (a regulation's short, admin-managed list, sent whole
  by the API: each level's number is checked against its action's effect). A list of the school's
  records never qualifies. **Known limits:** the rule needs type information (it is off where a
  file is linted without it), and it doesn't see options kept in `useState`, built in a custom hook,
  or mapped on a server page and passed down already typed as options — review checks those.
- **Search** (owner, 2026-11-22): every table a list searches gets the two generated columns
  `search_text` / `search_compact` (`search_fold` of its searched columns) with their trigram
  indexes, in its migration and as read-only fields in the Prisma schema (and `SEARCH_OMIT`), and its
  repository searches only through the shared helper (`searchWhere`, or `findAllWithPagination`'s
  `search`) — never `contains` / `mode: 'insensitive'` or `ILIKE` on name columns
  (`docs/ARCHITECTURE.md` → Search). The app never writes the search columns.
- **Exports** (Excel, print / PDF, the bank sheet) cover the whole set, read from the API — never
  the page on screen.
- **Guards:** `DataTable` throws outside production when handed more rows than its page size
  (`assertServerPage`); lint `local/no-client-list-work` (type-aware) fails on `.filter` / `.sort` /
  `.toSorted` / `.reduce` / `.slice(…)` and loop totals over any array of the API's record types
  (`packages/shared/src/types`), whatever the variable is called; and
  `apps/web/src/test/server-lists.guard.test.ts` fails on the idioms types can't see (the text
  matcher, case-folded `includes` or `includes(q)`, page slices — also from a computed start —, page
  counts or totals from an array's length, `.sort(` / `.toSorted(` / `localeCompare` on any array).
  An exception is one line: a `-- <why>` disable for the lint, or the line's exact text with its
  reason in the guard's allow-list (never a whole file) — static config from code or one record's
  own parts. A list of records never qualifies; a fetched record's parts are grouped by the API
  (e.g. payroll adjustments arrive on their line).

## Frontend rules and their guards (2026-12-05)

Each checkable frontend rule fails CI through the guard named here (rules audit, 2026-12-05;
tightened after the review of #417). An exception is written where it happens: an
`eslint-disable-next-line <rule> -- <why>` on the line, or an entry naming the exact line with its
reason in the guard test's allow-list — never a whole file. "Lint" is a rule in
`tooling/eslint/frontend-rules.mjs`, the one plugin both `apps/web` and `apps/website`'s
`eslint.config.mjs` load; a "guard" is a test in `src/test/`. The lint rules follow a value through
`const`s (and a `CONST.map` callback), so moving text, a class string or a style object into a
variable doesn't hide it.

| Rule | Guard |
|---|---|
| Every `t('…')` key exists (a missing one renders as the key) | guard `translation-keys.guard.test.ts` (both apps: any literal passed to `t` / `x.t` — `t('Plain English')` fails —, a template key's fixed start, and the calls of a translator bound to a group in the file, `tb('bold')`); the smoke specs' `expectNoRawKeys` (`e2e/support/raw-keys.ts`) for keys built at run time — after every `goto`, in `shoot()` / `settle()` (dialogs, menus, tabs, client navigations) and on the screen each test ends on; it fails on a whole key of our namespaces and on an existing key inside a sentence |
| No hard-coded user-facing text: text between tags, strings inside JSX, `placeholder` / `aria-label` / `title` / `alt` / `label` and other read-aloud props | lint `i18next/no-literal-string` (`jsx-only` + `I18N_ATTRIBUTES`, templates too; only code-shaped strings — `camelCase`, `kebab-case`, `CONSTANT`, `en` — pass) and lint `local/ui-text`: a string that reaches JSX through a `const`, a table column's `header:` and other UI-text option keys, `callApi`'s `successMessage` / `errorMessage`, and a translator called with anything but a dotted key |
| Toasts come from `handleResponse` (pass `callApi`'s `successMessage` / `errorMessage`), never `toast.*` in a component | lint `no-restricted-imports` of `sonner`'s `toast` outside `lib/handleResponse.ts` and `ui/toaster.tsx` |
| Tables through `DataTable` | lint `local/no-raw-table` (also `role="table"` / `grid` / `treegrid`; a chart's data table, the printed cash list and payslip and the notification-type switch list carry their reason) |
| Search boxes through `SearchInput` (a list) or `PickerSearch` (inside a picker) | lint `local/no-raw-search-input` (`type="search"` however written, `role="searchbox"`, `enterKeyHint="search"`, a `q` / `search` / `query` name or id, a search-ish placeholder, `aria-label` or label key) |
| Money and figures through `MoneyField` / `MoneyInput` / `NumberField` / `GroupedNumberInput` | guard `number-inputs.guard.test.ts` (also `TextField inputMode="decimal"` and a `type` / `inputMode` it can't read) |
| Light theme only: no `dark:` classes, dark tokens, `.dark`, `prefers-color-scheme: dark` or theme library | lint `local/no-dark-variant` (also `scheme-dark` and a `colorScheme` style); guard `design-rules.guard.test.ts` (CSS and `package.json`) |
| Colours from tokens: no hex, `rgb()` / `hsl()` / `oklch()`, named colours, arbitrary `bg-[red]` or palette classes — the UI kit included | lint `local/no-raw-colors`, `local/no-raw-svg-colors` (an illustration's own palette: the element carries `data-illustration="<why>"`, which covers it and what's inside — per element, never per file) |
| Logical direction: classes, inline styles (`marginLeft`, `left`, `textAlign: 'left'`) and CSS files | lint `local/no-physical-direction` (class strings in `const`s, `cva` and templates that reach `className`, style objects in `const`s); guard `design-rules.guard.test.ts` (CSS, also a four-value `inset:` and a horizontal `translate`; `PHYSICAL_OK` lines with why) |
| Every scroll container has `scrollbar-clean` | lint `local/scrollbar-clean` (both apps have the utility) |
| Times read 12-hour (AM/PM, ص/م) through `formatTime` / `formatTimeOfDay` | lint `local/no-24-hour-time` (`hour12: false`, `hourCycle: 'h23'`, `HH` / `kk` anywhere in a pattern, `toLocaleTimeString`, `toTimeString`, `toISOString().slice(11…)`, an hour or `timeStyle` in a locale that isn't 12-hour) outside `shared/lib/format.ts` |
| No list paged, searched, filtered, sorted or totalled in the browser | lint `local/no-client-list-work`; guard `server-lists.guard.test.ts` (Lists above) |
| Pickers over records search on the server (`server`), never a fixed list of loaded records | lint `local/server-pickers` (type-aware; Lists above); `PickerSource` makes `server` and `options` exclusive in the types |
| Smoke specs open a fixed month with data | lint `local/e2e-explicit-month` (above) |
| Every `eslint-disable`, `/* eslint rule: off */`, `@ts-ignore` / `@ts-expect-error` says why | lint `local/require-disable-reason` (web, website, api, shared): a reason of at least three words after `--` (or after the `@ts-` directive) |
| The website's `src/lib/` is folders by concern only (`erp/`, `security/`, `error-tracking/`): code one module uses lives in that module, a shared helper in `src/shared/lib/` | guard `lib-folders.guard.test.ts` (website): fails on any file directly in `src/lib/` |
| The web app's `src/lib/` is the API layer at the top (`api.ts`, `callApi.ts`, `handleResponse.ts`, `fetch-cache.ts`, `revalidate.ts`, `upload.ts`, …) and folders by concern for the rest (`error-tracking/`, `security/`): code one module uses lives in that module, a shared helper in `src/shared/lib/` | guard `lib-folders.guard.test.ts` (web): fails on any file directly in `src/lib/` that isn't in its API-layer list |

## Design changes: mockup first

- **Small** (a new field, a tweak inside the existing design system): build it, show screenshots.
- **Big** (a new screen type, a restyle, or changing how a screen lays out its content — a table
  becoming cards — or the navigation structure): make **three mockups** first (Arabic + English,
  phone + desktop), get the owner's pick, then build only that. Mockups live in `design/mockups/`.
- Whoever builds it — a developer or Claude — shows the mockups without being asked.

## The PR

- Targets `dev`. Title: `feat: <what it does>` (or `fix:` / `chore:`).
- Body (the template fills this in): the `Plan:` line (for a feature), what changed and why,
  the business rule (§ in the business doc), the test command and its result, the edge cases covered,
  screenshots.
- The body ends with a **Log entry**: two or three lines for the build log — what changed, decisions
  taken, anything left open.
- **A rule or guard added or removed updates `docs/RULES.md` in the same PR** (owner, 2026-12-05):
  its row, status and "Enforced by", and the summary counts. `scripts/tests/rules-doc.test.mjs` fails
  when a `## ` section here is missing from its coverage table, a rule id repeats, or the summary
  counts don't match the tables.
- **`Changed tests (fast)` reports first** (owner, 2026-12-03): within a few minutes it says whether
  the PR's new or changed tests pass (Where tests run). Fix a failure there without waiting for the
  full run. It is an early signal only: merging still needs every full check green.
- **Merging (CLAUDE.md rule 5, 2026-11-20):** into `dev`, the owner or Claude on his behalf — green
  CI and a `CODEOWNERS` approval. Claude merges its own checked PRs with the admin bypass, and
  reviews, approves and merges other contributors' PRs when clean. `testing` and `production`:
  the owner only.
  GitHub enforces it (owner, 2026-12-05): only merge commits are allowed (squash and rebase are
  off); on `testing` and `production` admins can't bypass protection, and all seven checks are
  required, the three "(GlitchTip down)" legs included, as on `dev`.
- **The build log has one writer: whoever merges** (owner, 2026-11-18). Right after a merge into
  `dev`, the merger adds the PR's log entry (and updates Next up) in a small docs-only PR. Parallel
  PRs all appending to the same spot of `docs/BUILD_LOG.md` (or `00-recent-changes.md`) is what made
  them conflict; with one writer and one file per business change they don't. At the start of each
  session, compare the log with the PRs merged into `dev` and add any entry that's missing.
  **Guard (P8):** `pnpm pr:check` fails a PR into `dev` that changes `docs/BUILD_LOG.md` from any
  branch but a `docs/log-*` one.

## Where tests run

Lint, typecheck and unit tests run locally and in CI. The owner's clone also skips the unit tests on
push (`git config ci.skipUnitTests true`, see Before opening a PR), so on the owner's machine every
test suite runs on CI only; the team keeps running them locally. Smoke specs and API e2e run locally for the
team as usual. **On the owner's machine they run on GitHub CI only** (owner, 2026-11-21): a marker file
`~/.config/school-erp/e2e-ci-only` makes `pnpm smoke`, the Playwright config and the API e2e setup
refuse to start there unless `GITHUB_ACTIONS=true` — which also covers every Claude agent on that
machine. A failure is fixed from CI's logs and artifacts. Review screenshots come from a short headless
capture script on a throwaway stack, not the suites.

**A fast early run of the PR's own tests** (owner, 2026-12-03). A PR's new or changed tests used to
run for the first time in the full CI (15–25 minutes), so one small mistake in a test cost a whole
cycle. The `Changed tests (fast)` job (`scripts/changed-tests.mjs`) reports in a few minutes. It
diffs the PR against its base and runs, per package:

- every added or changed test file: API unit (`apps/api/src/**/*.spec.ts`, and the seed's
  `apps/api/prisma/**/*.spec.ts`), API e2e
  (`apps/api/test/*.e2e-spec.ts`, on a Postgres service set up like the API e2e job's), web and
  website (`src/**/*.test.ts(x)`), shared (`*.spec.ts`) and the repo scripts' tests
  (`scripts/tests/*.test.mjs`);
- plus the unit tests that import a changed source file of the same package (`jest
  --findRelatedTests`, `vitest related`), when 25 source files or fewer changed in that package —
  above that, only the changed test files. A change in `packages/shared` doesn't pull in api or web
  tests, and e2e specs run only when they changed themselves;
- not the smoke specs (they need the whole stack built).

A PR with nothing to run (docs only, config) passes in seconds with "nothing to run". The job
summary lists each package: what ran, how many files and tests, pass or fail. **It is an early
signal only.** It runs alongside the full jobs, nothing waits on it and it isn't required; the full
jobs still run every test, and merging still needs every one of them green. Nothing is skipped.

**Streamed pages: read only after the stream settles** (2026-11-22). Next.js streams a page's content
after its shell: the content arrives as a hidden copy (`<div hidden id="S:0">`) and React swaps it in
on the next animation frame. Until then the same element exists twice. A one-shot read
(`textContent()`, `evaluate()`, a strict `getByText`) that lands in that gap fails with "resolved to 2
elements"; the gap is longer on busy CI runners and grows with more data. That is why it never showed
locally and appeared on #222 only once its seed added two users. Every smoke spec therefore calls
`settleStreams()` (`apps/web/e2e/support/stream.ts`), which makes each `goto` wait until no hidden
`S:` copy is left (10 s; longer is a real bug and fails with the page and ids), and logs the longest
wait per file. Prefer retrying assertions (`toHaveText`, `toHaveCount`) for values anyway. Image checks
ignore images inside a hidden streamed copy and lazy images below the fold (neither loads until shown).

**Every smoke run creates its own data** (owner, 2026-12-03). A spec creates the records it needs
on each run, tagged with a per-run suffix, and never looks up or reuses a record left over from an
earlier run. CI starts from an empty database, but the deployed `dev` keeps its data, so a reused
record goes stale as days pass (a job created as "closed" is "not found" a month later) and the spec
fails although nothing broke. The seeded demo accounts are the only shared records specs rely on.

**Every API e2e spec file cleans up after itself** (2026-12-05). The spec files share one database
and run one after another, so a row one file leaves behind changes what a later file sees — and
only when CI's file order puts them that way round. #414: `recruitment-intake` left two employees,
and `hr-visibility`'s "HR manager sees every employee" failed weeks later when the order changed.
A spec file deletes everything it created in its `afterAll`, children before parents (employees
through `deleteEmployees` in `test/helpers/employees.ts`), and puts back any setting or row it
changed. A spec file that boots the app also calls `cleanUpSideEffects()` (`test/helpers/side-effects.ts`)
at its top level: it removes what the app wrote on its own (outbox events, notifications, job runs,
sign-in counters) and puts school settings and numbering counters back — needed in every such file,
because whichever file runs first creates a counter's row. **The row guard enforces it**: the e2e environment (`apps/api/test/row-guard/environment.ts`)
counts the rows of every table in the schema (read from `information_schema`, so a new table is
covered with no list to update) before a spec file runs and after its last `afterAll`, and fails the
file with each table whose count changed and by how much. A table that can't be cleaned goes on
`test/row-guard/allow-list.ts` with its reason (today only `audit_entries`, append-only by design);
an entry for a table that doesn't exist fails every file, and one whose table no file changed in a
full run fails the run (`global-teardown.ts`), so the list never keeps dead entries.
`test/row-guard.e2e-spec.ts` tests the comparison both ways and runs a leaking and a clean fixture
spec through the real environment. Never loosen another test's expectations to absorb a leak; fix
the cleanup of the file the guard names.

**Tests create data the way the app does** (2026-11-22): through the API, or a shared fixture that
applies the same rules — not by writing rows straight to the database, unless the test is about the
database itself. A row the API would refuse (a violation with no levels) breaks other screens in ways
that look like app bugs (#229's penalties search returned 500 only because its test made one).

## Review

What reviewers check — **the plan first** (Plans above), then the code:

0. The plan: every template heading is filled in or "not needed — <reason>", the code does what the
   plan says and nothing it leaves out of scope. **"Plan: not needed" is checked too: if the feature
   touches money, business rules, permissions or the data model (or adds a screen or flow), the
   missing plan is a must-fix finding.** For business or money rules, the [blind
   scenarios](#blind-scenarios-a-second-reader-who-never-saw-the-code) exist, each became a test named
   after it, and each disagreement was reported as a bug, a misread or a spec gap. The [time
   walk](#time-walk-the-same-record-on-different-days) is covered: boundary days, actions shown at each
   step, a second click.
1. The rules match the business doc.
2. Layers: no Prisma outside repositories and `database/`, no rules in controllers, no reaching into
   another module's repository. **Guards (D9–D11, module order):** `pnpm deps:check`
   (`.dependency-cruiser.cjs`) fails an import that goes up the module order — core ← hr ← academics
   ← students ← the rest ← accounting — in the API and the web app; the API lint fails a service (or
   anything outside `database/`, repositories and controllers, the exception filter and config
   included) that imports `DatabaseService` or reaches the transaction client (`txHost.tx`,
   `const { tx } = this.txHost`, a `get db()`); `module-rules.spec.ts` (`apps/api/src/`) fails a
   module that exports a repository (from its `@Module` or `index.ts`), and a Prisma write
   (`.<model>.create/update/upsert/delete…`, a nested `<relation>: { create|update|delete… }`, a
   `BaseRepository` of the model, or raw `INSERT INTO` / `UPDATE` / `DELETE FROM`) on a table another
   module owns (owners: the `// ── <owner>` sections of `schema.prisma`). Code outside every module
   writes nothing, except the helpers its `SHARED_WRITERS` names with a reason — today only
   `common/repositories/counters.ts`, the shared counters.
   **Guard (D35 / M4, pure `domain/`):** `deps:check`'s `api-domain-is-pure` rule fails a file in a
   module's `domain/` folder (`modules/<m>/domain/` or `modules/<m>/<area>/domain/`, found by path,
   no folder list) that imports anything but its own `domain/` folder and `@school-erp/shared` — so
   no NestJS, Prisma, `database/`, service, repository, controller, Node I/O or other module. Specs
   are left out (they may load fixtures). `scripts/tests/domain-purity.test.mjs` proves the rule on
   fixtures and fails a `domain/` folder outside `fees`, `exams` and `hr`.
3. Reuse: nothing written twice.
4. Permissions enforced on the backend, not just hidden in the UI.
5. Edge cases tested, including a cross-user/permission test for id endpoints. **Guard (S17):**
   `id-isolation.spec.ts` (`apps/api/src/core/permissions/`) lists every route that takes an id — in
   its path, or an employee, manager, contract, job, application or stage id in its body or query —
   whose permission is row-scoped (own_stage / own_team / self), whose service narrows a whole-school
   key to a scoped one (`SCOPED_IN_SERVICE`: `hr.contracts.manage`, `core.audit.view`), or that is
   `@SignedIn`. Each needs `// isolation: <METHOD /path>` above a test in an API e2e spec that makes
   that request — the whole path — and asserts `.expect(404)` for an id in the path (a 403 may be the
   guard refusing a mistyped role, never reaching the row; add a positive control: the same user
   reaching their own row) or the answer's status for an id in the body or query, then checks the
   rows. `OPEN_CONTAINERS` names the rare path-id route whose row is the whole school's, with a
   reason. Whole-school permissions (the guard decides), `@Public` and `@ServiceKey` routes are out.
6. i18n and RTL: both languages, logical classes, nothing hardcoded (the guards are listed in
   [Frontend rules and their guards](#frontend-rules-and-their-guards-2026-12-05)).
7. Shared building blocks, not hand-rolled copies: money and number inputs go through `MoneyField` /
   `MoneyInput` / `GroupedNumberInput`, tables through `DataTable`, search through `SearchInput`.
8. Every new screen is looked at in its **loading** state too, not only loaded: the skeleton traces the
   whole page — header buttons, status pills, tabs, filters — and the route is listed in the skeleton
   shape check (`apps/web/e2e/support/skeletons.ts`). Screenshots in the PR show loaded and loading.
9. Error handling and tracking (Errors above): no swallowed errors, 4xx for refusals and 5xx for bugs,
   no names or values in error messages, and new background work through the job runner or the outbox.

How:

- **An independent (cold) review on every feature before merge** (owner, 2026-11-23): a fresh agent
  (Opus) that wrote none of it reads the plan, the business section and the diff cold — read-only
  (`gh pr diff`, `git show`), never switching a checkout, running no suites — and is given the code,
  not the author's conclusions. It checks the list above plus access control, business rules, data
  leaks and **life over time** (each record walked through its states with "today" moving: what
  shows as current, which actions appear, what a second click does). It reports findings ranked
  blocking / should-fix / nit, each with the exact path and a failure scenario. The author checks
  each in the code; real ones are fixed in the same PR with a test that fails without the fix, the
  rest go to the owner. For a PR that changes a screen, Claude also looks at the screenshots (EN
  desktop, AR phone, loading state) before merging.
- Review within **one working day**.
- Mark comments **must fix** or **nit**. Nits don't block.
- Comments are about the code, not the person.
- Into `dev`: green CI and one `CODEOWNERS` approval; Claude merges for the owner (Git workflow
  above). Merge commit, delete the branch.
- Into `testing` / `production`: the owner approves and merges.

## Environments and QA

Three environments on our server: **dev**, **testing** and **prod** (see `docs/ARCHITECTURE.md` →
Hosting).

- Every merge to `dev` deploys to the **dev** environment. Operations (Hafez / Arousi) test each
  ticket there and report issues as new tickets.
- A broken dev environment is fixed on a new `fix/` branch and PR, never by pushing to `dev`.
- Every merge to `testing` deploys to the **testing** environment. It's where full QA, the
  school's review, and speed/load checks with realistic data happen.

## Releases

- Fixed rhythm, e.g. **every two weeks**.
- **Release candidate:** PR `dev` → `testing`, title `rc: <summary>`. Approved by Abdallah. Merge
  with a **merge commit**. Problems found on testing are fixed through `dev` as usual, then
  `dev` → `testing` again.
- **Release:** PR `testing` → `production`, title `release: <summary>`, with short release notes for
  the school. It contains exactly what passed on testing.
- Approvals: **Abdallah** (technical) + **Hafez or Arousi** (QA sign-off on testing).
- Promotion PRs (`dev` → `testing`, `testing` → `production`) use a **merge commit — never squash**,
  so the three branches keep the same history.
- **(team rule)** No Vercel: the merge builds and tags a Docker image **per changed app** in CI
  (`api-vX.Y.Z`, `web-vX.Y.Z`, `website-vX.Y.Z`; an app whose code and dependencies didn't change
  keeps its version and isn't rebuilt), then each school's prod deployment of that app is moved to
  the new tag, school by school. An API release runs its migrations first; the rollout stops on the
  first failure. A website-only fix is a website-only release (ARCHITECTURE → Deployment model).
- Record which version of each app each school runs.
- **A release PR into `production` needs a passed dry run** (below) on the exact build being
  released. Link its record in the PR.

## Demo dry run (before every client demo and every release)

Automated tests prove the pieces work; a dry run proves the **story** works in front of a person.
It finds what tests don't: a warning that's out of date until you press another button, a picker
with no search, wrong Arabic grammar, a Save button nobody finds.

**When**
- Before every client demo (at least one day before, so there's time to fix).
- Before every release PR `testing` → `production`.
- After any change to a screen that is part of the demo script.

**Who:** the lead developer drives; one operations person (Hafez or Arousi) watches as "the
client" and notes anything confusing. Either can run it alone if needed.

**How**
1. Use a **copy** of the demo/testing database — never the real data you'll demo from or a school's
   production data. `docs/demo/DRY_RUN.md` has the commands.
2. Run the built app (production build, not dev mode), signed in as a normal user.
3. Walk the script in `docs/demo/DEMO_SCRIPT.md` step by step, **in Arabic first, then English**,
   then the key screens **on a phone width**.
4. **Check the numbers by hand** at each money step (day value, deductions, net, payslip totals).
5. Note every finding, however small, with the screen and what felt wrong.
6. Afterwards: delete the copy, stop the servers.

**Output**
- A record in `docs/demo/dry-runs/YYYY-MM-DD.md`: build (commit), who, what passed, findings.
- Each finding becomes a ticket (or an item in `docs/BUILD_LOG.md` → Next up) marked
  **must fix before the demo** or **later**. Must-fix items are fixed, then the affected steps are
  walked again.
- Update the script when the product changes, in the same PR as the change.

## Hotfixes

Same path, faster: `fix/<name>` → PR into `dev` → check on dev → `dev` → `testing` → check →
`testing` → `production`. Never commit a fix straight to `testing` or `production`.

## Tickets

- One shared board. The operations contact turns school requests into tickets.
- Abdallah sizes each ticket and classifies it: **setting**, **change to an existing module**, or
  **new module**. A change that adds behaviour is a feature: it starts with its plan unless it's
  small, and every new module has one (Plans above).
- The weekly sync reviews the board.
