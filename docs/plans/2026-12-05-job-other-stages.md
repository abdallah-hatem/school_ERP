# Plan — A job's other stages ("Also teaches in") (2026-12-05)

Owner request, 2026-12-05 ("start it"). One branch `feature/job-other-stages`, one PR into `dev`.

## Spec

- No spec of its own: the owner's request is the spec, and it copies an existing rule — an
  employee's **other stages** (§3 → Employee record, "Also teaches in": optional, never the main
  stage, each once, a newly picked stage must be shown).
- Business sections: **§12** (`docs/business/12-recruitment.md` → Job posts, Applying, Hiring, Who
  can do what) and §2's "their stage" (`docs/business/02-roles.md`), which already covers a stage
  head's main and other stages.
- Business doc change: §12 gets a **DECIDED (owner, 2026-12-05)** line under Job posts, the website
  and hiring lines mention the other stages, and "a job's stage decides who in a stage sees it"
  becomes "a job's stages (main or other)". Recent change
  `docs/business/recent-changes/2026-12-05-NNN-job-other-stages.md`.

## Scope / out of scope

**In:** a job post's other stages — stored (a join table like `employee_stages`), edited in the job
form (create, edit, copy), shown on the job page, the jobs list and the careers website (list and
job page, EN and AR); every "their stage" check on jobs and applications uses main **or** other
stages; the jobs list's stage filter matches either; the employee pre-filled from an application
gets the job's other stages in "Also teaches in"; the job's History records them by name.

**Out:** nothing else changes in who may do what (the keys and roles stay); no change to the
applications pipeline, the deadline close or retention; no filter by "main stage only".

## Design

None — follows existing screens. The job form gets the employee form's own "Also teaches in" control
(removable tags + a searched picker) right after Stage; the job page shows an "Also teaches in" fact
next to Stage; the jobs list's Stage cell lists the main stage then the others ("Primary · KG"); the
careers website's facts show every stage joined with " · ". No layout or navigation change.

## Tasks

| # | Task | Class | Depends on |
|---|---|---|---|
| T1 | Migration `recruitment_job_stages` (job, stage; PK both; stage index; job Cascade, stage Restrict) and the Prisma model | logic | — |
| T2 | Shared: `otherStageIds` in the job create/edit schemas (≤ 20 uuids), `otherStages` on `JobListItem`, `otherStages` on `EmployeeDraft`, `otherStages` on the website job summary (default `[]`) | logic | T1 |
| T3 | API jobs: write and validate the other stages (create, edit, copy), audit snapshot, list filter, scope (`jobInScope`, `jobScopeWhere`) over main + others | logic | T2 |
| T4 | API applications, CVs, notifications, History, hire draft: the same scope helpers; the draft carries the visible other stages | logic | T3 |
| T5 | API website: the other stages in the job list and page payloads | logic | T3 |
| T6 | Web: the job form's "Also teaches in" (HR's control, made generic), the job page fact, the jobs list cell, the hire form pre-fill | ui | T3, T4 |
| T7 | Website: "Primary · Preparatory" in the job row and the job page, EN and AR | ui | T5 |
| T8 | Tests (unit, e2e isolation), docs (§12, recent change), screenshots | logic | all |

## Edge cases

| # | Case | Outcome | Source |
|---|---|---|---|
| E1 | The main stage among the other stages, or one stage twice | 400 `INVALID_OTHER_STAGES`, nothing saved | §3 rule, owner 2026-12-05 |
| E2 | An unknown stage among them | 400 `INVALID_OTHER_STAGES` | §3 rule |
| E3 | A **newly picked** hidden stage | 400 `INVALID_OTHER_STAGES`; a hidden one the job **already had** stays when kept | §3 ("a newly picked stage must be shown"), G-20 |
| E4 | Edit changes the main stage to one of the other stages, other stages not sent | it leaves the other stages (it is the main one now); the form does the same as you pick it | §3, employee form |
| E5 | Edit sends neither | the other stages are untouched; nothing changed → no audit change | CONVENTIONS → Audit log |
| E6 | Copy a job whose other stage was hidden since | the copy leaves it out (as for the main stage, G-17); visible ones are copied | owner 2026-12-05, G-17 |
| E7 | A stage head of an **other** stage | sees the job, its applications, their CVs, its notifications, its History and Activity entries, its counts; can't see their own application (G-6) | owner 2026-12-05, §2 |
| E8 | A stage head of an unrelated stage | 404 on the job, its applications and CVs; not in lists, counts, History, notifications | §2 |
| E9 | The "no stage" entry among the other stages | allowed like on an employee, but gives nobody stage reach (as the main "no stage" entry) and the website leaves it out | §3, §12 |
| E10 | No main stage but other stages | the job is at those stages: their heads see it; the website and lists show them, "Whole school" only when there are none | owner 2026-12-05 ("main **or** other") |
| E11 | A stage-scoped manager (if a school ever gives one `recruitment.jobs.manage` by stage) changes the stages | refused (404) when the job would leave their reach; reach = main or other | spec → New permissions |
| E12 | Filter the jobs list by stage X | jobs whose main **or** other stage is X, paged and counted in SQL | owner 2026-12-05 |
| E13 | Hire: the job's main stage hidden since | the employee's main stage is left empty (as today), its visible other stages are pre-filled; HR picks a main, and picking one already listed moves it out of the list | §12 Hiring, §3 |
| E14 | Hire: HR edits the pre-filled stages before saving | saved as HR left them (HR's own create and rules) | owner 2026-12-05 |
| E15 | More than 20 other stages | 400 `VALIDATION_FAILED` (as for an employee) | §3 |

## Time walk

One job, Primary main, KG other; Laila heads KG.

1. **Created (draft) on 1 Mar** — Laila (KG head, `recruitment.jobs.view` own stages) sees it in the
   list and on its page; Sami (Secondary head) gets 404. History: "Also teaches in: KG".
2. **Published 2 Mar, applications arrive** — Laila is shown the job's new-applications notification
   only if she can manage applications (she can't by default: none); she sees the applications and
   opens their CVs; Sami doesn't.
3. **KG hidden on 15 Mar** (Settings) — the job keeps KG: Laila still sees it; editing the job without
   touching the stages saves; re-adding KG after removing it is refused (hidden). The website still
   shows "Primary · KG".
4. **Laila's own stages change on 20 Mar** (HR moves her to Secondary) — from her next request she no
   longer sees the job, its applications, CVs or History; nothing is stored per head, so nothing to
   clean up. Her bell's old items re-check on read (§11) and drop out.
5. **Copied on 31 Mar (last day of the month)** — the copy has Primary, but not KG (hidden since).
6. **Closed at its deadline, archived** — nothing about the stages changes; an archived job is
   read-only (the stages can't be edited, 409 `JOB_ARCHIVED`).
7. **A second click** on Save with the same stages writes nothing and no audit change.

## Blind scenarios

Not needed — no money and no new business rule: it applies the existing §3 rule for other stages and
the existing §2 "their stage" rule to jobs. The isolation e2e tests cover the access rule.

## Permissions and scope

No new key. `recruitment.jobs.view` / `.manage`, `recruitment.applications.view` / `.review` /
`.manage` keep their roles; their `own_stage` scope now covers a job when its main **or** any other
stage is one of the user's stages (the user's main and other stages, core's `scopeFor`). The "no
stage" entry never gives reach. Writes still need the view key's reach too.

## Audit

No new endpoint. `recruitment.job.create`, `.update` and `.copy` record `otherStageIds` (the stages'
names in both languages, like `stageId`); the History shows them under "Also teaches in" (the
existing audit field label). `recruitment.job.delete` keeps them in its before.

## Notifications

No new notification. Who is told about a job's new applications or its closing at the deadline is
decided by the same scope check, which now covers the other stages (sending and re-checking on read).

## i18n / RTL

New keys in `recruitment.json` (EN + AR): the job form's "Also teaches in" field, hint, add, search,
remove and empty texts; the job page's fact. Website `careers` EN + AR: "Stages" / "المراحل" when
there are several. Stage names come from the list items in the page's language. Tags use logical
padding (`ps`/`pe`).

## Errors and monitoring

Refusals are 4xx: 400 `INVALID_OTHER_STAGES` (E1–E3), 400 `VALIDATION_FAILED` (E15), 404
`JOB_NOT_FOUND` (E8, E11), 409 `JOB_ARCHIVED`. No background work and no outside integration.

## Screens and loading states

Changed screens: New / Edit job (form), the job page (Details), the jobs list (Stage cell), Create
employee record (pre-filled), the careers job list and job page. No new route. The job page's details
skeleton draws the added fact (its block count follows the facts); the form's skeleton is the form
itself. Lists stay server-paged; the stage filter runs in SQL.

## Tests

- **Unit (API):** `jobInScope` over main and other stages; the jobs service's create / edit / copy
  rules (E1–E6, E11); the hire draft (E13); the website mapping (E9, E10).
- **API e2e:** `recruitment-job-other-stages.e2e-spec.ts` — isolation: a head of an other stage sees
  the job, its list row, its applications, a CV, the History, and the filter; a head of an unrelated
  stage gets 404 / nothing; audit entry with the names; copy drops a hidden stage.
- **Web unit:** the job form's request mapping and the hire pre-fill.
- **Website unit:** the facts line with several stages.
- All on CI only (owner's machine; CONVENTIONS → Where tests run).

## Review

The independent cold review before merge (CONVENTIONS → Review); the owner (or Claude for him)
merges into `dev`.

## Log entry

Job posts have other stages ("Also teaches in"), stored in `recruitment_job_stages`: set in the job
form and copied (hidden ones dropped), shown in the ERP and on the careers website, used by every
stage scope on jobs and applications and by the stage filter, and pre-filled on the employee created
from an application.
