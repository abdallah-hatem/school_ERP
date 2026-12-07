# Rules and what enforces them

Every rule this project follows, where it is written, and what (if anything) stops it from being
broken. Checked against `dev` and the live GitHub settings on 2026-12-05. **When a rule or a guard is
added or removed, update this file in the same PR** (`docs/CONVENTIONS.md` → The PR).

## How to read it

| Status | Meaning |
|---|---|
| **Enforced** | A check fails CI, or GitHub refuses the merge. The "Enforced by" cell names the exact file, lint rule, CI step or setting. |
| **Partly** | Something checks part of the rule, or only some screens. The gap column says what slips through. |
| **Not enforced** | The rule could be checked by a script but nothing checks it today. The gap column says how. |
| **Review only** | A person (or the review agent) has to judge it; the cell says why a script can't. |
| **Claude behaviour** | A rule for how Claude and its agents work on this repo. The cell says what holds it: a hook, a marker file, a GitHub setting — or nothing but written instructions. |

Sources: **CL** `CLAUDE.md` · **CV** `docs/CONVENTIONS.md` · **AR** `docs/ARCHITECTURE.md` ·
**LE** `.claude/LEARNINGS.md` · **BF / BB / BS** the `building-frontends` / `building-backends` /
`build-software` skills (where the project overrides a skill, the project's rule is listed) ·
**OW** the owner's personal working rules for Claude.

Effort for a gap: **S** under half a day · **M** one to two days · **L** more.

Where the checks run:

- **`pnpm ci:local`** (`scripts/ci-local.sh`): lint, typecheck, unit tests, `deps:check`
  (`.dependency-cruiser.cjs`), `plans:check` (`scripts/check-feature-plans.sh`) and `pr:check`
  (`scripts/check-pr-rules.mjs`). The pre-push hook (`simple-git-hooks` in `package.json`) runs it, and
  CI's required **"Lint, typecheck, unit tests, module rules"** job runs the same script.
- **Lint:** `apps/web/eslint.config.mjs`, `apps/website/eslint.config.mjs`, `apps/api/eslint.config.mjs`,
  `packages/shared/eslint.config.mjs`. The frontend rule plugin both frontends load is
  `tooling/eslint/frontend-rules.mjs` (`local/*` rules); the API's own rules are
  in `apps/api/eslint-rules/` (`no-swallowed-errors`, `no-stray-timers`, `no-stray-scheduling`,
  `no-void-promise`, `no-detached-promise`).
- **Guard tests:** `apps/web/src/test/*.guard.test.ts(x)`, `apps/website/src/test/*.guard.test.ts`, the
  API's scan specs (`apps/api/src/**/…-declarations.spec.ts`, `…-coverage.spec.ts`,
  `module-rules.spec.ts`, `id-isolation.spec.ts`), `packages/shared/test/*.spec.ts`,
  `scripts/tests/*.test.mjs`.
- **CI** (`.github/workflows/ci.yml`): API e2e and smoke (`desktop-en`, `phone-ar`), each also run with
  GlitchTip down; the API e2e job also runs "Schema matches the migrations". `security.yml` runs gitleaks
  and an advisory `pnpm audit`.
- **GitHub settings** (read with `gh api` on 2026-12-05):

  | Branch | Required checks | Up to date | Approval | Admins can bypass |
  |---|---|---|---|---|
  | `dev` | all 7 | no (owner's choice) | 1 CODEOWNERS | **yes** |
  | `testing` | all 7 | yes | 1 CODEOWNERS | no |
  | `production` | all 7 | yes | 1 CODEOWNERS | no |

  All three: no force pushes, no deletion. Repository: merge commits only (squash and rebase off);
  "delete branch on merge" on (2026-12-05). `.github/CODEOWNERS` gives every path to the owner.

## Summary

| Area | Enforced | Partly | Not enforced | Review only | Claude behaviour | Total |
|---|---|---|---|---|---|---|
| UI and design | 18 | 13 | 3 | 5 | 0 | 39 |
| i18n and RTL | 8 | 1 | 0 | 1 | 0 | 10 |
| Frontend data and lists | 8 | 0 | 0 | 1 | 0 | 9 |
| Backend and API | 21 | 4 | 2 | 6 | 0 | 33 |
| Security and permissions | 17 | 2 | 0 | 2 | 0 | 21 |
| Audit log | 8 | 1 | 0 | 2 | 0 | 11 |
| Database and migrations | 4 | 1 | 4 | 0 | 0 | 9 |
| Tests | 4 | 1 | 1 | 7 | 0 | 13 |
| PRs, branches and releases | 13 | 2 | 7 | 4 | 0 | 26 |
| Docs | 3 | 2 | 1 | 2 | 0 | 8 |
| Deploy and hosting | 0 | 1 | 4 | 3 | 0 | 8 |
| Agent and Claude process | 0 | 0 | 0 | 0 | 18 | 18 |
| **All** | **104** | **28** | **22** | **33** | **18** | **205** |

Compared with the first audit this morning (156 rules on `dev` @ `00fd4697`: 63 enforced, 27 partly,
42 none, 24 review only): #412, #414, #417, #421, #428 and the GitHub settings change moved 26 of those rules to Enforced.
This list also adds the rules written since (the website contract, the e2e row guard), the
`build-software` skill's rules, the hosting rules and the rules for how Claude works (the morning's
P22 and the cold review now sit there), so it is longer.

## UI and design

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| U1 | Colours only from design tokens: no hex, colour functions, named colours or palette classes | CL, BF | Enforced | lint `local/no-raw-colors`, `local/no-raw-svg-colors` (web and website, UI kit included; an illustration carries `data-illustration="<why>"`) | — |
| U2 | Light theme only: no `dark:` classes, dark tokens or theme toggle | CL | Enforced | lint `local/no-dark-variant`; `design-rules.guard.test.ts` (CSS and `package.json`, both apps) | — |
| U3 | No native select, checkbox, radio, date, file, range, colour, progress or details controls | BF | Enforced | `no-restricted-syntax` in the web and website lint configs (outside the UI kit) | — |
| U4 | Money and number inputs go through `MoneyField` / `MoneyInput` / `NumberField` / `GroupedNumberInput` | CV, LE | Enforced | `apps/web/src/test/number-inputs.guard.test.ts` (also `TextField inputMode="decimal"` and unreadable `type`s) | — |
| U5 | Tables go through `DataTable` | CV, BF | Enforced | lint `local/no-raw-table` (also `role="table"`/`grid`) | — |
| U6 | Search boxes go through `SearchInput` (lists) or `PickerSearch` (pickers) | CV | Enforced | lint `local/no-raw-search-input` | — |
| U7 | A skeleton has the shape of its screen; a changed component updates its skeleton | CV, AR, LE | Enforced | smoke `e2e/23-skeletons*.spec.ts` (±8px, rows ±2px), `skeleton-button.guard.test.tsx` | — |
| U8 | Every `loading.tsx` is listed in the skeleton shape check | AR, LE | Enforced | `skeleton-coverage.guard.test.ts` | — |
| U9 | A table column that isn't one line of text declares `skeleton:` | CV | Enforced | `column-skeletons.guard.test.ts` | — |
| U10 | A tile with several facts shows one per bullet | LE | Enforced | `tile-facts.guard.test.tsx` plus a `StatTile` runtime throw | — |
| U12 | Skeletons, not spinners; a spinner only in a submitting button | BF | Partly | the shared `Button` has the busy state | Nothing stops a page-level spinner. Lint: ban `animate-spin` and `Spinner` outside the button, toaster and filter controls. S |
| U13 | Every scroll container has `scrollbar-clean` | BF | Enforced | lint `local/scrollbar-clean` (both apps) | — |
| U14 | Overlay heights use `dvh`, never `vh`; dialogs capped at the viewport | BF | Partly | the shared `Dialog` and `Sheet` follow it | A one-off can still use `vh` / `h-screen`. Lint the class strings. S |
| U15 | Every clickable thing shows the pointer cursor, a disabled one `not-allowed`, nothing else the pointer | BF, CV | Enforced | `pointer-cursor.guard.test.ts` (web, website); smoke cursor check `e2e/support/cursor.ts`, wired into every page by `settleStreams()` | — |
| U16 | Small controls are at least 44×44px on touch | AR, BF | Partly | `expectTapTargets` (`e2e/support/ui.ts`) in a few phone specs | Run it on every screen in the phone shard. M |
| U17 | No sideways scroll at phone or tablet width | CL, BF | Partly | `expectNoHorizontalScroll` in 13 of 78 smoke specs | Loop every screen in the phone shard. M |
| U18 | Every list with search or filters has `ClearFilters` | AR, BF | Partly | smoke `e2e/21-clear-filters*.spec.ts` for some screens | Static scan: a file rendering `SearchInput` / `FilterSelect` must render `ClearFilters` or the shared toolbar. S |
| U19 | Paging, search, filters and tabs never move the viewport (`scroll: false`) | BF | Partly | the shared `Pagination` and filter controls; smoke `e2e/19-paging-scroll*` | Lint `router.push/replace` and `?`-links for `scroll: false`. S |
| U20 | Pagination is always shown, with a page-size choice | BF | Enforced | built into `DataTable`, which U5 makes every table use | — |
| U21 | Payroll tables use `PAYROLL_PAGINATION` and `scrollHeight="screen"` | AR | Partly | the API's `PayrollPaginationQueryDto` caps it | No check on the web side. Scan `DataTable` uses in payroll and accounting. S |
| U22 | A required field has an asterisk and `required` | BF | Enforced | the shared fields (`shared/components/form/fields.tsx`) own the label; raw inputs are banned by U3 | — |
| U23 | Every input has a translated placeholder that is a real example | BF | Not enforced | — | Lint: field components must have a `placeholder` prop (translation already enforced by I2). S |
| U24 | Prose fields (notes, description, address) are a `Textarea` | BF | Review only | which fields are prose is a judgement | A hint lint on field names. S |
| U25 | Inputs are 16px on phones (no zoom on focus) | BF | Enforced | built into `ui/input.tsx`, which U3 makes every input use | — |
| U26 | One icon set, through `ui/icons.tsx` | BF | Partly | there is no other icon dependency | Lint `no-restricted-imports` for other icon packages. S |
| U27 | Times show as 12-hour with AM/PM (ص/م) through the shared formatter | LE | Enforced | lint `local/no-24-hour-time` (outside `shared/lib/format.ts`) | — |
| U28 | A person or record shown by name in a list links to its page | BF, AR | Partly | smoke `e2e/18-employee-links*` for some screens | Static scan of table cells rendering a name without `EmployeeLink`. M |
| U29 | Save is disabled until something changed; the Save row stays pinned | BF | Partly | the shared `FormActionBar`; smoke `e2e/17-form-actions*` for some forms | Run the check over every form screen. M |
| U30 | Record tabs share a `layout.tsx` (the header doesn't flash) | BF | Partly | smoke `e2e/30-tab-switch*` | A new record type with tabs isn't added automatically. S |
| U31 | Opening an overlay never shifts the page | BF | Not enforced | — | Smoke: compare positions before and after opening a dialog, select and sheet. S |
| U32 | Toasts come only from `handleResponse` | BF | Enforced | lint `no-restricted-imports` of `sonner`'s `toast` outside `lib/handleResponse.ts` and the toaster | — |
| U33 | Motion is 150–250ms, transform and opacity only, respects reduced motion | BF | Not enforced | — | Lint class strings: ban `transition-all`, `ease-in`, long durations. Reduced motion stays review. S |
| U34 | Error pages: 404 status, in-shell not-found, reference code, `global-error` | AR | Enforced | smoke `e2e/35-error-pages*.spec.ts`; `apps/web/src/core/auth/routes.test.ts` | — |
| U35 | Mockups first (three options, AR + EN, phone + desktop) for a layout or navigation change | CL, CV | Review only | whether a change is "big" is a judgement | Hint: fail when the navigation or sidebar list changes and the PR body has no mockup link. S |
| U36 | Don't repeat on a screen what its tiles already show | LE | Review only | design judgement | — |
| U37 | A record's attachments show on its row in every list of those records | LE | Review only | which lists show which records is a product call | — |
| U38 | Money columns fit the largest realistic figure | BF | Review only | needs worst-case data and a look (the `break-ui` pass) | — |
| U39 | A dialog is sized to its content, its actions in a fixed footer | BF | Partly | the shared `Dialog` has sizes and the footer | Choosing the size is review. — |
| M6 | Numbers show grouped (`100,000`) through `Money` / `format*` | BF | Partly | the column-skeleton scan knows the formatters | A raw number rendered as text isn't flagged. Lint money-named values rendered without a formatter. M |

## i18n and RTL

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| I1 | `en` and `ar` have the same keys | CL, CV, AR | Enforced | `packages/shared/test/shared.spec.ts` | — |
| I2 | No hard-coded text people read: tag text, strings in JSX, `placeholder` / `aria-label` / `title` / `alt` / `label`, table headers, toast text | CL, BF | Enforced | lint `i18next/no-literal-string` (`jsx-only` + `I18N_ATTRIBUTES`) and `local/ui-text`, both apps | — |
| I3 | Every `t('…')` key exists (a missing one renders as the key) | CV | Enforced | `translation-keys.guard.test.ts` (both apps); smoke `expectNoRawKeys` (`e2e/support/raw-keys.ts`) for keys built at run time | — |
| I4 | Logical direction only (`ms/me/ps/pe/start/end`), in classes, inline styles and CSS | CL, AR, BF | Enforced | lint `local/no-physical-direction`; `design-rules.guard.test.ts` (CSS) | — |
| I5 | Moves, chevrons and slides flip in RTL | AR, BF | Partly | `design-rules.guard.test.ts` fails a horizontal `translate` in CSS | Class strings (`translate-x-*`, `slide-in-from-left`) aren't checked; chevrons stay review. S |
| I6 | Counts use the six plural forms in both languages | AR | Enforced | `packages/shared/test/shared.spec.ts` | — |
| I7 | Audit actions, permissions, notification types and error codes have EN and AR text | CV, AR | Enforced | `packages/shared/test/audit.spec.ts`, `permissions.spec.ts`, `notifications.spec.ts`, `shared.spec.ts` | — |
| I8 | Arabic labels use the verbal-noun form ("تعديل…", "اعتماد…") | CV | Review only | a language judgement | — |
| I9 | Screens are checked in Arabic at phone width | CL, BF | Enforced | the required `Smoke (phone-ar)` check | — |
| I10 | Search folds Arabic and Latin the same way in the database and in the browser | AR | Enforced | `apps/api/test/search-fold.e2e-spec.ts` | — |

## Frontend data and lists

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| D5 | Frontend modules import each other only through `index.ts`; `core` and `shared` never import `modules` | CL, AR | Enforced | lint `boundaries/dependencies` (web); `deps:check` (web and website) | — |
| D6 | `fetch` only in `src/lib` and each module's `apis.ts` | CL, BF | Enforced | lint `no-restricted-globals` (web); `apps/web/src/lib/fetch-cache.test.ts` | — |
| D37 | Lists are the server's: no paging, search, filtering or sorting in the browser | CV, AR, LE, BF | Enforced | lint `local/no-client-list-work` (type-aware); `server-lists.guard.test.ts`; `DataTable`'s `assertServerPage` | — |
| M3 | Figures over "all N" come from the API, never summed in the browser | CV, BF | Enforced | lint `local/no-client-list-work` (`.reduce` and loop totals over API record types) | — |
| M1 | Money inputs group thousands as you type | LE, BF | Enforced | `number-inputs.guard.test.ts`; smoke `e2e/10-number-input.spec.ts` | — |
| D38 | Pickers over records ask the API (`server` / `useServerOptions`), never a fixed list of loaded records | CV | Enforced | lint `local/server-pickers` (type-aware: a component's `options` / `groups` or a hand-made `server={{ options }}` built from the API's record types; RuleTester `apps/web/src/test/server-pickers.rule.test.ts`); `PickerSource` (`ui/combobox.tsx`) makes `server` and `options` exclusive in the types | — |
| D39 | Exports (Excel, print, bank sheet) read the whole set from the API | CV, AR | Review only | which data an export needs is per export | An e2e per export with more rows than one page. M |
| F1 | The website reads every ERP answer through `readErpAnswer` | CV | Enforced | `apps/website/src/test/erp-contract.guard.test.ts` | — |
| F2 | `src/lib/` is folders by concern (the web app also keeps its named API-layer files at the top, the website nothing else); code one module uses lives in that module | CV, AR | Enforced | `apps/website/src/test/lib-folders.guard.test.ts`; `apps/web/src/test/lib-folders.guard.test.ts` | — |

## Backend and API

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| D1 | API modules live in `src/modules/`; another module only through its `index.ts` | CL, AR | Enforced | API lint `boundaries/dependencies`; `deps:check` `api-module-front-door-only` | — |
| D2 | `core` never imports `modules`; `common` imports neither | AR | Enforced | API lint; `deps:check` | — |
| D3 | Module order core ← hr ← academics ← students ← the rest ← accounting, no cycles | CL, AR | Enforced | `.dependency-cruiser.cjs` `*-module-order-*` rules (generated per level, API and web), `no-circular`, `*-nothing-into-accounting` | — |
| D4 | `packages/shared` imports no framework | CL, AR | Enforced | shared lint; `deps:check` `shared-no-framework` | — |
| D7 | Prisma value imports only in repositories and `database/` | AR, BB | Enforced | API lint `@typescript-eslint/no-restricted-imports` | — |
| D8 | Controllers: no Prisma, no `database/`, no `@Res()` | BB, CV | Enforced | API lint (controller zone) | — |
| D9 | Services never query the database directly | CV, AR | Enforced | API lint zone 1b (`DatabaseService`, `txHost.tx`, `get db()`) | — |
| D10 | A module never exports its repository | AR | Enforced | `apps/api/src/module-rules.spec.ts` | — |
| D11 | Only the owning module writes its tables | CL, AR | Enforced | `apps/api/src/module-rules.spec.ts` (owners from the `schema.prisma` sections) | — |
| D12 | Events only through `DomainEvents.publish` | AR, CV | Enforced | `core/events/events-usage.spec.ts` | — |
| D14 | Must-deliver events go through the outbox | AR | Enforced | typecheck (`DomainEventMap`, `MUST_DELIVER_EVENTS`) | — |
| D15 | Event listeners are idempotent | AR, CV | Review only | semantic; outbox listeners are protected by the delivery mark, plain ones aren't | A harness running each listener twice. M |
| D16 | No separate-connection write inside a request's transaction | AR | Enforced | `database/connections.spec.ts` | — |
| D17 | Background work only through the job runner or the outbox: no bare timers or fire-and-forget | CV | Enforced | API lint, in `src/` outside `core/jobs`: `local/no-stray-timers` (timers, `process.nextTick`, timer modules; a timeout that only stops a wait carries a reasoned disable), `local/no-stray-scheduling` (`@nestjs/schedule`, `cron`, `node-cron`, `node-schedule`, `bullmq`, `agenda`), `local/no-detached-promise` (type-aware: a discarded promise statement, `.catch` or not); on every API `.ts`: `local/no-void-promise` (type-aware: `void promise` can't dodge `no-floating-promises`) — `apps/api/eslint-rules/`, tests in `src/core/jobs/no-stray-background-work.rule.spec.ts` | — |
| D18 | Every body, query and param is a DTO class with every field validated | BB | Partly | the global `ValidationPipe` (`forbidNonWhitelisted`) refuses undecorated fields at run time | A test that every DTO property has class-validator metadata. S |
| D19 | Every list endpoint is paginated (limit ≤ 100, payroll ≤ 500) | BB, AR | Partly | the caps in `common/dto/pagination-query.dto.ts` | "Every list is paginated" isn't checked: scan list `@Get`s for a pagination DTO. M |
| D27 | `process.env` only in `src/config` | BB, AR | Enforced | API lint | — |
| D28 | No unsafe raw SQL; no `console` in the API | BB | Enforced | API lint | — |
| D29 | Refusals are a coded 4xx, bugs a 5xx; no hand-built error answers | CV, BB | Partly | the global exception filter; `test/debug-errors.e2e-spec.ts` | A hand-built `{ success: false }` isn't flagged; the 4xx/5xx choice is review. S |
| D30 | Never swallow an error: a `catch` re-throws, reports, or says why | CV | Enforced | lint `local/no-swallowed-errors` (`apps/api/eslint-rules/no-swallowed-errors.js`) | — |
| D31 | Error messages carry ids and codes, never names or values | CV | Review only | a script can't tell a name from an id | Hint lint on `.name` / `.email` inside `throw` text. S |
| D32 | Only the needed fields reach a response (`select`) | BB | Review only | semantic | Snapshot of response keys per endpoint. L |
| D34 | Per-school differences only through settings and flags; no school names in code | CL, AR | Not enforced | — | Keep the client names in a CI secret and search the diff; flag new `custom/` folders. M |
| D35 | Full domain modelling only in fees, exams, payroll and penalties; `domain/` is pure | CL, AR | Enforced | `deps:check` `api-domain-is-pure` (a `domain/` file imports only its own folder and `@school-erp/shared`; any `modules/<m>[/<area>]/domain/`, specs excluded); `scripts/tests/domain-purity.test.mjs` (the rule on fixtures; `domain/` only in fees, exams, hr) | — |
| D36 | Code never matches a stage by its name | AR | Review only | needs reading intent | Hint search for name comparisons. S |
| M4 | Heavy money rules are pure functions | CL, AR | Enforced | `packages/shared` is framework-free (D4); `deps:check` `api-domain-is-pure` keeps `domain/` pure (D35) | — |
| M7 | The accounting payroll-tax record is written once per HR run | AR | Enforced | `apps/api/test/accounting-payroll.e2e-spec.ts` | — |
| W1 | Website contract v1 only grows: new fields have defaults the website can live without | CV | Enforced | `apps/website/src/test/erp-contract.guard.test.ts` (an extra field at every level is accepted) | — |
| W2 | Removing, renaming or tightening a v1 field needs `/v2` | CV | Not enforced | — | A snapshot of v1's fields and types that fails when one disappears or changes (adding passes). S |
| W3 | The ERP's own answers are checked against the strict contract | CV | Enforced | `apps/api/test/website-api.e2e-spec.ts`; `packages/shared/test/website-api.spec.ts` | — |
| B1 | A new outside integration wraps expected failures in an error code | CV | Review only | per integration | — |
| B2 | No new monitoring SDK, tracing or analytics without the no-effect proof | CV, LE | Partly | the GlitchTip-down CI legs prove it for error tracking | A new tool must add its own "down" leg; nothing asks for it. — |
| B3 | A new runtime (worker, process) starts error tracking the same way | CV | Review only | there is one runtime today | — |

## Security and permissions

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| S1 | Every endpoint declares exactly one of `@Permission`, `@SignedIn`, `@Public` | CV, AR | Enforced | `core/permissions/permission-declarations.spec.ts`; the fail-closed `PermissionGuard` | — |
| S2 | The `@Public` / `@SignedIn` lists are fixed (adding one changes a test) | CV | Enforced | same spec | — |
| S3 | Permission keys are typed and have EN and AR label and description | CV, AR | Enforced | typecheck; `packages/shared/test/permissions.spec.ts` | — |
| S4 | `@ServiceKey` routes only under `/internal/website/v1/`, only on the internal port, always audited | CV, AR | Enforced | the permission and audit declaration specs; `test/service-key.e2e-spec.ts`, `test/website-api.e2e-spec.ts` | — |
| S5 | Every dashboard page guards with its screen entry; the sidebar matches | AR | Enforced | `apps/web/src/core/auth/screen-guards.test.ts` | — |
| S6 | App sections fail closed; a new route group must be classified | AR | Enforced | `apps/web/src/core/auth/routes.test.ts` | — |
| S7 | Role × screen access matrix holds | AR | Enforced | smoke `e2e/24-role-access.spec.ts` | — |
| S8 | The screens hide what a user can't do (`<Can>`, `useCan`) | CV | Review only | cosmetic; the API guard is the real protection (S1) | — |
| S9 | Every upload folder is registered with `canOpen`; sensitive ones record openings | CV, AR | Enforced | `core/settings/files/file-folders.guard.spec.ts`; `test/file-access.e2e-spec.ts` | — |
| S10 | Uploads are checked by their bytes, never the name; SVG is converted | CV, AR | Partly | unit tests for today's types | A new upload type is review. — |
| S11 | Sign-in, password, export and upload endpoints are rate-limited | CV, AR | Enforced | `common/rate-limit/rate-limit-coverage.spec.ts` | — |
| S12 | Nonce CSP, never `'unsafe-inline'` in `script-src`; a new origin comes with its test | CV, AR | Enforced | `apps/web/src/lib/security/security-headers.test.ts`; smoke `e2e/34-security-headers.spec.ts`; `test/security.e2e-spec.ts` | — |
| S13 | No per-user answer in Next's cache; API calls only through `apiFetch` | AR | Enforced | `apps/web/src/lib/fetch-cache.test.ts` | — |
| S14 | Never cache pages at Cloudflare: every page is `private, no-store` | CL | Partly | smoke `e2e/35-error-pages*` checks error pages only; the Cloudflare rules live outside the repo | Smoke: every screen's `Cache-Control` is private or no-store; a scheduled `curl -I` on dev/testing for a cache HIT. S |
| S15 | The website's ERP key is read only in `erp.ts` and never reaches the browser | AR | Enforced | `apps/website/src/lib/erp/erp-guard.test.ts`; `apps/website/scripts/check-client-bundle.mjs` | — |
| S16 | No secrets in the code | BB, AR | Enforced | gitleaks in `.github/workflows/security.yml` | — |
| S17 | Every endpoint taking an id of a row-scoped record has a cross-user test | CV, BB | Enforced | `core/permissions/id-isolation.spec.ts` (a `// isolation:` test per route) | — |
| S18 | Ownership and scope never come from ids in the body or the path | BB | Review only | semantic; S17 covers it indirectly | — |
| S19 | Tooling never changes the app (GlitchTip down gives the same results) | LE, CV | Enforced | the "(GlitchTip down)" legs of API e2e and smoke, required on `dev`, `testing` and `production` | — |
| S20 | Error tracking starts only in `initErrorTracking`, with the scrubber | CV | Enforced | `common/error-tracking/error-tracking.spec.ts`; `apps/web/src/lib/error-tracking/error-tracking.test.ts` | — |
| S21 | `TRUST_PROXY=true` is refused | AR | Enforced | the API's start-up env validation | — |

## Audit log

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| A1 | Every POST / PATCH / PUT / DELETE is `@Audited` or `@NotAudited('<reason>')` | CL, CV, AR | Enforced | `core/audit/audit-declarations.spec.ts` | — |
| A2 | No `@NotAudited('wired in …')` placeholders | CL, CV | Enforced | same spec | — |
| A3 | Writes by the website's service key are always audited | CV | Enforced | same spec | — |
| A4 | Every audit action has EN and AR sentences and field labels | CV, AR | Enforced | same spec; `packages/shared/test/audit.spec.ts` | — |
| A5 | An `@Audited` endpoint really records its action, and a test proves it | CL, CV | Enforced | `core/audit/audit-coverage.spec.ts`; the `AuditedInterceptor` fails an unrecorded write | — |
| A6 | Audit tests check the actor and changed fields, and that a rolled-back change leaves no entry | CV | Partly | A5 makes every action asserted at least once | Actor, fields and rollback aren't required. M |
| A7 | Modules write the audit only through `AuditService` | AR | Enforced | API lint front doors; `deps:check` | — |
| A8 | The audit table is append-only | AR | Enforced | a database trigger (migration); `test/audit.e2e-spec.ts` | — |
| A9 | Secrets are dropped from entries; money stays in piastres | AR | Enforced | the audit unit tests | — |
| A10 | `@NotAudited` only with a real reason | CV | Review only | whether a reason is real is a judgement | — |
| A11 | An audit label keeps both names (EN and AR) when the record has them | AR | Review only | per record type | Type the label as `{en, ar}` for such records. M |

## Database and migrations

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| D20 | Search only through `searchWhere` / `findAllWithPagination`; never `contains` or `ILIKE` on names | CV, AR | Not enforced | — (clean at the last sweep) | Scan repositories for `contains:` / `ILIKE` outside the search helper. S |
| D21 | The app never writes the generated search columns | AR | Enforced | `common/repositories/search.spec.ts` | — |
| D22 | A searched table has the search columns, trigram indexes and its `SEARCH_OMIT` entry | CV, AR | Partly | the e2e search tests cover today's tables | Scan: each searched model has both fields and the entry. S |
| D23 | An index on every foreign key and filtered column | BB | Not enforced | — | Parse `schema.prisma`: every relation field is in an index, unique or id. S |
| D24 | Never edit an applied migration | CV, AR, BB | Enforced | `pnpm pr:check` (`scripts/check-pr-rules.mjs`) | — |
| D25 | A schema change comes with its migration | CV | Enforced | CI API e2e step "Schema matches the migrations" (`prisma migrate diff --exit-code`) | — |
| D26 | Migration folders are unique, well named, and later than `dev`'s latest | CV, AR | Enforced | `pnpm pr:check` | — |
| D33 | No `school_id` or `branch_id`; one database per school | CL | Not enforced | — (clean today) | Search `schema.prisma` and `src` for them. S |
| M2 | Money is never a `Float` (piastres or Decimal) | BB, AR | Not enforced | — (clean today) | Scan `schema.prisma` for `Float` and money-named fields of the wrong type. S |

## Tests

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| T1 | Every API e2e spec file cleans up everything it created | CV | Enforced | the row guard (`apps/api/test/row-guard/environment.ts`, `allow-list.ts`, `global-teardown.ts`; tested by `test/row-guard.e2e-spec.ts`) | — |
| U11 | Date-based smoke specs open a fixed month with data, never "this month" | CV | Enforced | lint `local/e2e-explicit-month` | — |
| T2 | Every smoke spec waits for streamed pages to settle (`settleStreams()`) | CV | Partly | all 78 specs call it today | A new spec that forgets isn't flagged. Lint or a guard test over `e2e/*.spec.ts`. S |
| T3 | API e2e and smoke (desktop and Arabic phone) pass on every PR before merging | CL, CV | Enforced | the 7 required checks on `dev`, `testing` and `production` | — |
| T4 | `Changed tests (fast)` is only an early signal; merging needs every full check | CV | Enforced | it isn't a required check; the full jobs are | — |
| D40 | Tests create data through the API or shared fixtures, not raw rows | CV | Review only | a test about the database itself may write rows | Lint `test/**` for direct creates outside helpers. S |
| D41 | Smoke specs create their own per-run data and never reuse leftovers | CV | Review only | needs reading what a spec looks up | — |
| D42 | A fix comes with a test that fails without it | CV, BB | Review only | "fails without it" can't be checked statically | Hint: fail a `fix/` PR that touches no test file (label to waive). S |
| M5 | Each blind scenario (`S7 — …`) becomes a test named after it | CV, OW | Not enforced | — | Script: every `S<n>` in `docs/specs/*-scenarios.md` appears in a test title. S |
| T5 | Tests prove behaviour, never appearance | BS | Review only | judgement | — |
| T6 | Each planned edge case has a test named after it | BS | Review only | the plan's wording varies | — |
| T7 | Specs and tests walk each record through time, boundary days included | CV, OW | Review only | judgement | — |
| T8 | Every changed screen with user data gets a worst-case (`break-ui`) pass and a UI audit | BS | Review only | a look, done by agents | — |

## PRs, branches and releases

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| P1 | A `feature/` PR has a `Plan:` line; a plan fills every template heading | CL, CV | Enforced | `scripts/check-feature-plans.sh` (`plans:check`); tests in `scripts/tests/check-feature-plans.test.mjs` | — |
| P2 | A new module always has a plan | CV | Enforced | same script | — |
| P3 | Whether a feature is "small" (no plan) | CV | Review only | judgement; the independent review checks it | — |
| P4 | Conventional commit and PR titles (`feat:`, `fix:`, `rc:`, `release:`…) | CV | Not enforced | — | `pr:check` reads the PR title from the event. S |
| P5 | Branch names `feature/ fix/ chore/ docs/ refactor/` | CV | Not enforced | — | `pr:check` on the head branch (allow `dev`, `testing` for promotions). S |
| P6 | Merge the latest `dev` before opening a PR | CL, CV | Partly | `ci-local.sh` warns locally; GitHub refuses a conflicting branch | `dev` doesn't require up-to-date branches, by the owner's choice. — |
| P7 | One task per PR, under ~400 changed lines | CV | Not enforced | — | An advisory CI note above 400 lines. S |
| P11 | Promotion is one way: `testing` only from `dev`, `production` only from `testing` | CL, CV | Enforced | `pnpm pr:check` | — |
| P12 | Merge commits only, never squash | CL, CV | Enforced | repository setting: squash and rebase merges off | — |
| P13 | Only the owner merges into `testing` and `production`; no admin bypass there | CL, LE | Enforced | CODEOWNERS approval on both; admins can't bypass | — |
| P14 | A release PR into `production` links a passed dry-run record | CL, CV | Not enforced | — | `pr:check` on PRs into `production`: the body links a recent `docs/demo/dry-runs/*.md` that exists. S |
| P16 | A PR that changes a screen carries screenshots (EN desktop, AR phone, loading) | CV, LE | Not enforced | — | CI: when screen files change, the PR body must contain images. S |
| P17 | The PR body ends with a "Log entry" | CV | Not enforced | — | `pr:check` on the PR body (skip `docs/log-*`). S |
| P18 | Pushes go through the `ci:local` hook; CI runs the same script | CV | Enforced | `simple-git-hooks` pre-push; the CI checks job | — |
| P19 | Shared code, lint configs and the schema need the owner's approval | CV, AR | Enforced | `.github/CODEOWNERS`; "require code owner reviews" on all four branches | — |
| P20 | Nobody pushes straight to `dev`, `testing` or `production`; no force push or delete | CL, CV | Enforced | branch protection | — |
| P21 | Every `eslint-disable` and `@ts-` directive says why | BF, BB | Enforced | lint `local/require-disable-reason` (web, website, API, shared) | — |
| P24 | Nothing written twice that exists in `common/`, `shared/` or another module | CV, BF, BB | Review only | duplication is a judgement | An advisory `jscpd` report. S |
| R1 | Into `dev`: green CI and one CODEOWNERS approval | CL, CV | Enforced | branch protection on `dev` (the admin bypass is C3's gap) | — |
| R2 | `testing` and `production` take only up-to-date branches | CV | Enforced | "require branches to be up to date" on all three | — |
| R3 | A release needs the owner's approval and the operations QA sign-off | CV | Partly | the owner's approval (CODEOWNERS) | The QA sign-off isn't recorded anywhere a check can read. — |
| R4 | The branch is deleted after a merge | CV, OW | Enforced | GitHub "Automatically delete head branches" (protected `dev`, `testing`, `production` are never deleted) | — |
| R6 | When the post-merge run on `dev` fails, fixing `dev` comes before anything else | CV | Not enforced | — | A check that fails other PRs while `dev`'s latest run is red. S |
| R7 | A release PR contains exactly what passed on `testing` | CV | Enforced | P11 (only from `testing`) plus up-to-date branches (R2) | — |
| M8 | A dry run checks money by hand before a demo or release | CL, CV | Review only | a person walking the script | The record is checkable (P14). — |
| R8 | Review within one working day; comments marked must fix or nit | CV | Review only | team habit | — |

## Docs

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| D13 | `docs/EVENTS.md` matches the event publishers, listeners and transactions | CV, AR | Enforced | `apps/api/src/common/events/events-doc.spec.ts` | — |
| P8 | Only the merger's `docs/log-*` PR edits `docs/BUILD_LOG.md` | CV, LE | Enforced | `pnpm pr:check` | — |
| P9 | A business change adds one new `recent-changes/YYYY-MM-DD-NNN-*.md`; never edits another | CV | Enforced | `pnpm pr:check` | — |
| P10 | A changed business rule updates `docs/BUSINESS_LOGIC.md` in the same PR | CV, BS | Review only | whether a rule changed is a judgement (the alignment review checks it) | — |
| P15 | The demo script is updated with any change to a screen it covers | CL, CV | Review only | needs a map from screens to script steps | A warning when a mapped route changes without the script. M |
| DOC1 | Client material (names, logo, regulations) is seed data only, never code or docs | CL | Partly | the client seed folder is git-ignored (`**/seed-data.local/`) | Nothing searches a PR for the client's names (same fix as D34). M |
| DOC2 | A new limit is documented in `env.validation.ts`, `.env.example` and the Security table | CV | Not enforced | — | A test that every env key has a line in `.env.example`. S |
| DOC3 | A rule or guard added or removed updates this file in the same PR | CV | Partly | `scripts/tests/rules-doc.test.mjs`: every `## ` section of `docs/CONVENTIONS.md` is listed below | That a new guard is listed is review. — |

## Deploy and hosting

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| H1 | No Vercel: our own VPS runs Coolify with dev, testing and prod | CL | Review only | the server setup lives outside the repo | — |
| H2 | `dev` and `testing` deploy themselves on merge | CL, CV | Review only | a Coolify setting outside the repo | — |
| H3 | A `production` merge builds a versioned Docker image per changed app in CI | CL, CV | Not enforced | — | Not built yet: no release workflow in `.github/workflows/`. L |
| H4 | The image ships no source, runs as `USER node`, uses a frozen lockfile | AR, BB, CL | Partly | `deploy/docker/Dockerfile.api` and `Dockerfile.website` comply | No web image yet, and no CI builds one to check it. M |
| H5 | An API release runs its migrations first; the rollout stops at the first failure | CV | Not enforced | — | Part of H3's rollout script. M |
| H6 | Record which version of each app each school runs | CV | Not enforced | — | Part of H3 (a versions file the rollout writes). S |
| H7 | Smoke-check after every deploy; roll back first if it fails | BS | Not enforced | — | A post-deploy job running the read-only specs against the environment. M |
| H8 | Server setup follows the `deploying-to-vps` skill (hardening, backups, monitoring) | CL | Review only | outside the repo | — |

## Agent and Claude process

How Claude and its agents work on this repo. None of these can fail CI; the "Enforced by" cell says
what holds each one.

| # | Rule | Source | Status | Enforced by | Gap / how it could be checked |
|---|---|---|---|---|---|
| P22 | On the owner's machine, smoke and API e2e run on CI only | LE, CV | Claude behaviour | the marker file `~/.config/school-erp/e2e-ci-only`: `scripts/smoke.sh`, the Playwright config and the API e2e setup refuse to start unless on CI | — |
| C1 | On the owner's machine, unit tests run on CI only too | LE, OW | Claude behaviour | the per-clone `git config ci.skipUnitTests true`, read by `ci-local.sh` | A direct `pnpm test` still runs; the jest / vitest setup could read the marker file too. S |
| C2 | Agents wait for CI on their final commit (a foreground `until gh pr checks …` loop) and fix failures before handing back | LE | Claude behaviour | nothing — written in every agent brief | — |
| C3 | Claude merges into `dev` for the owner: its own green, screen-checked PRs with `gh pr merge --admin`; others' after a clean review | CL, LE | Claude behaviour | nothing — and `--admin` on `dev` also skips the required checks, so a red PR could be merged | A ruleset that requires the checks with no bypass, leaving only the approval bypassable; or a merge script that refuses unless every check is green. S |
| C4 | Never `--admin` into `testing` or `production` | CL, LE | Claude behaviour | GitHub refuses on both (admins can't bypass) | — |
| C5 | A merge watcher takes the PR number from `gh pr create`'s output and checks the branch name before merging | OW | Claude behaviour | nothing — instructions | — |
| C6 | Before merging a feature, a fresh agent that wrote none of it reviews it cold; real findings are fixed with tests | CV, OW | Claude behaviour | nothing — instructions | The reviewer could leave a marked PR review that a check requires. M |
| C7 | Before merging a PR that changes a screen, Claude looks at its screenshots (EN desktop, AR phone, loading), taken on a throwaway stack | CV, LE | Claude behaviour | nothing — instructions (P16 is the checkable half) | — |
| C8 | Whoever merges writes the build log right after the merge; each session starts by adding any missing entry | CV, LE, BS | Claude behaviour | nothing — P8 only stops others from writing it | A scheduled check comparing merged PRs with the log. S |
| C9 | Never push without the owner's explicit ask | CL | Claude behaviour | nothing in the repo — Claude's permission settings | — |
| C10 | Commits use the owner's author identity, checked before the first commit in a clone | CL | Claude behaviour | nothing — instructions | — |
| C11 | Never `--no-verify` | CV, OW | Claude behaviour | nothing locally; CI runs the same checks anyway | — |
| C12 | After a merge, remove the agent's worktree and delete its branch | OW | Claude behaviour | nothing — instructions (R4 would delete the remote branch) | — |
| C13 | Close Docker, servers and simulators when done; stop only what you started | OW | Claude behaviour | partly: a SubagentStop hook in the owner's personal Claude settings kills what a finished agent left in its worktree | — |
| C14 | Agents stay off the shared dev servers and the shared database; they use a throwaway stack | LE | Claude behaviour | nothing — written in every agent brief | — |
| C15 | A defect found means fixing the whole class and adding a guard; every checkable rule gets one | OW | Claude behaviour | nothing — this file tracks what is still missing | — |
| C16 | Business or money features get blind scenarios from an agent that never read the code | CV, OW | Claude behaviour | nothing — instructions (M5 is the checkable half) | — |
| C17 | Everyone's skills update once a day | CV | Claude behaviour | the `SessionStart` hook in `.claude/settings.json` runs `scripts/update-skills.sh` | — |

## Biggest gaps

The not-enforced rules most worth a guard next, roughly in order of risk:

1. **C3 — `--admin` on `dev` skips the required checks.** A red PR can be merged. Fix with a ruleset
   that requires the checks with no bypass (keeping only the approval bypassable), or a merge script
   that refuses on any red or pending check. S.
2. **H3–H7 — the release pipeline isn't built.** No CI image build, no web image, no rollout or
   per-school version record, no post-deploy smoke. Needed before the first school goes live. L.
3. **P16 / P17 / P4 / P5 — the PR body and names.** Screenshots on screen changes, the Log entry,
   conventional titles and branch names: one extension of `pr:check` that reads the PR event. S.
4. **P14 — a release PR without a dry-run record.** Same `pr:check` extension, on PRs into
   `production`. S.
5. **D34 / DOC1 — a client's name in code or docs.** Keep the names in a CI secret and search each PR.
   M.
6. **Small frontend bans (U12, U14, U26, U33, I5).** Page spinners, `vh` heights, other icon packages,
   `transition-all`, unmirrored slides: a few `local/*` rules. S.

Next after these: W2 (a v1 contract snapshot), M5 (scenario ids in test titles), D23 (foreign-key
indexes), D20, D33 and M2 (cheap schema and repository scans), and U16 /
U17 (tap targets and sideways scroll on every phone screen).

## CONVENTIONS sections covered here

`scripts/tests/rules-doc.test.mjs` fails when a `## ` section of `docs/CONVENTIONS.md` is missing
from this list, so a new section of rules can't skip this file.

| CONVENTIONS section | Rules here |
|---|---|
| Ownership | P19 |
| Claude Code setup (once per clone) | C17 |
| Branches | P5, P11, P20, R1, R2 |
| Before opening a PR | P1, P6, P7, P8, P9, P18, D24–D26, U7, U9, U11, U15 |
| Plans: a feature starts with one, unless it's small (owner, 2026-12-02) | P1–P3, M5, T7 |
| Audit log: every write is an action | A1–A11 |
| Permissions: every endpoint declares who may use it | S1–S4, S8 |
| Security: origins, uploads, limits (2026-11-22) | S9–S12, DOC2 |
| Errors: bugs reach error tracking (owner, 2026-12-01) | D17, D29–D31, B1–B3, S19, S20 |
| Website contract: v1 only grows (owner, 2026-12-05) | F1, W1–W3 |
| Lists: the server pages, searches, filters, sorts and totals (owner, 2026-11-21) | D37, D38, D39, D20, D22, M3 |
| Frontend rules and their guards (2026-12-05) | U1–U6, U13, U27, U32, I2–I4, P21 |
| Design changes: mockup first | U35 |
| The PR | P4, P12, P16, P17, C3, C8, DOC3 |
| Where tests run | P22, C1, T1–T4, D40, D41 |
| Review | D9–D11, D3, S17, C6, C7, P24, R8 |
| Environments and QA | H2, R6 |
| Releases | H3–H6, R3, R7, P12, P14 |
| Demo dry run (before every client demo and every release) | M8, P14, P15 |
| Hotfixes | P11 |
| Tickets | P3 |
