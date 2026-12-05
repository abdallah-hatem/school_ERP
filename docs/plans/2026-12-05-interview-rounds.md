# Plan — Interview rounds (2026-12-05)

Owner request (2026-12-05, "start it"): the Interview stage stops holding one date, time and place
and holds **interview rounds** instead. Branch `feature/interview-rounds`.

## Spec

- Business: §12 Recruitment → Working through applications (`docs/business/12-recruitment.md`),
  §2 (who can do what), §7 (Settings → Recruitment), §9 (activity log). The line "Interview stage
  can hold a date, time and place for the record" becomes the **DECIDED (owner, 2026-12-05)** rules
  below; the recent change is `docs/business/recent-changes/2026-12-05-083-interview-rounds.md`.
- Spec: `docs/specs/2026-12-03-recruitment.md` → The pipeline. Its "Changing the interview" and
  "Interview may carry an optional date and time and a place" are replaced by this plan (no separate
  spec file: the rules are all here and in §12).
- Base plan: `docs/plans/2026-12-03-recruitment-plan.md` (T5 pipeline, T11 application page).

### The rules (DECIDED, owner 2026-12-05; the details are the lead's calls, marked "lead")

1. An application at **Interview** holds any number of **rounds** (at most 20 — lead). Each round:
   a **type** (from Settings → Recruitment → Interview round types), a **date and time** (on the
   school's clock, picked in half hours, shown 12-hour), an optional **place** (≤ 200), optional
   **interviewers** (up to 5 staff members, picked from HR's employees — lead: staff is the simplest
   list consistent with the app, the Add employee and "Link an existing employee" pickers already
   search it), an optional **note** (≤ 1,000), and a **result**: Scheduled, Passed, Didn't pass,
   Didn't attend.
2. Rounds are **added, edited, cancelled and given a result only while the application is at
   Interview** (lead). In every other stage — Offer, Hired, Rejected, Withdrawn, and back in
   Shortlisted — they are shown, read-only. Moving Offer → Interview makes them editable again. An
   archived job and a deleted application are read-only as everywhere (G-1).
3. **Cancel** keeps the round, marked cancelled with who and when; a cancelled round can't be edited
   or given a result, and doesn't count in "Round 2 of 3". There is no delete.
4. The application page lists the rounds **in date order** (then the order they were added), each
   with its number ("Round 2"), type, date and time, place, interviewers, result and note. A round
   whose time has passed with no result reads "Result not recorded" (warning), so it is never shown
   as upcoming.
5. The applications list shows, under an Interview application's stage, one short line: the **next
   round still scheduled** ("Round 2 of 3 · Technical, Tue 9 Dec 10:00 AM"), else the last round
   with its result ("Round 3 of 3 · Principal · Passed"). Worked out by the API.
6. **Round types** are a school-editable list in Settings → Recruitment, like the other lists:
   add, rename, hide / show, **move up / down**; no delete. Seeded with four generic types: HR,
   Technical, Demo lesson, Principal (fixed ids, in every school's database). A hidden type stays on
   the rounds that have it; new rounds and edits to another type can't pick it.
7. **Moving to Interview** is a plain move now (no dialog); the rounds card then offers **Add
   round**. Rejecting with "didn't attend the interview" stays as it is. No invitation is sent.
8. **Old data** (lead): every application with an interview date or place gets **one round** with
   that date and place, **no type** (shown as "Interview"), result Scheduled, then the two old
   columns go. No data is lost. A round with no date (the old place-only interviews) reads "Date not
   set"; editing it asks for a date and a type.
9. **Permissions**: whoever may manage applications for the job (`recruitment.applications.manage`
   with `…view`, the job's stage scope) manages its rounds; whoever may view the application sees
   them. Round types: read with `recruitment.jobs.view` (every recruitment role, as Settings →
   Recruitment), changed with `recruitment.settings.edit`. No new permission key.
10. **Audit**: each round add, edit, cancel and result is one entry on the **application**
    (reference only), in words in both languages; round types are entries of their own.
11. Deleting an application (retention or Delete now) deletes its rounds with its notes.
12. Two people editing the same round: each write carries the round's version; a stale one is 409
    `INTERVIEW_ROUND_CHANGED` naming who changed it and when ("Reload"); the same change twice is a
    no-op.

## Scope / out of scope

**In:** the two tables (round types, rounds + interviewers) and the data migration; the round types
endpoints and their Settings card; the rounds endpoints; rounds on the application page (add / edit
dialog, result, cancel) and the line on the applications list; History words; seed (types, and the
demo's Interview application gets a passed HR round and a scheduled Technical one); smoke and e2e
specs; docs.

**Out:** invitations or calendar files (needs email, Planned); scorecards per criterion; interviewer
availability; rounds on the careers website (applicants never see them); reminders when a round's
time passes (a notification would need its own owner decision).

## Design

None — follows existing screens: the rounds card is one more card on the application page (like
Notes), the dialog is the old interview dialog's fields plus type, interviewers and note, the list
line is a second line in the stage cell, and the Settings card is the managed-list card (stages,
departments) with Move up / Move down in its row menu. No layout or navigation change (CLAUDE.md
rule 9).

## Tasks

| # | Task | Class | Depends on |
|---|---|---|---|
| R1 | Shared: result enum, limits, zod bodies, types, error codes, audit actions + entity type, EN/AR words (recruitment, audit, errors, settings) | logic | — |
| R2 | Schema + migration: `recruitment_interview_types` (seeded four, search columns), `recruitment_interview_rounds`, `recruitment_interview_round_interviewers`; old interview columns moved into rounds, then dropped | logic | R1 |
| R3 | API round types: `GET/POST/PATCH /recruitment/interview-types`, `POST …/:id/move` (up / down) | logic | R2 |
| R4 | API rounds: `POST /recruitment/applications/:id/rounds`, `PATCH …/rounds/:roundId`, `PUT …/rounds/:roundId/result`, `POST …/rounds/:roundId/cancel`; rounds on the application, the list's round line; purge deletes rounds; the move body loses the interview fields | logic | R2 |
| R5 | Web: rounds card + round dialog + result + cancel on the application page; list line; Settings → Recruitment round types card; History words; skeletons | ui | R3, R4 |
| R6 | Seed, smoke spec, e2e specs (rounds, isolation, audit), unit tests | surface | R4, R5 |
| R7 | Docs: §12, recent change, DEMO_SCRIPT step 10, recruitment spec pointers | surface | — |

## Edge cases

| # | Case | Outcome | Source |
|---|---|---|---|
| E1 | Add a round while the application is New, Shortlisted, Offer, Hired, Rejected or Withdrawn | 409 `APPLICATION_NOT_AT_INTERVIEW`, nothing written | rule 2 |
| E2 | Add / edit / result / cancel on an archived job | 409 `JOB_ARCHIVED` | G-1 |
| E3 | …on a deleted application | 409 `APPLICATION_DELETED` | §12 Privacy |
| E4 | …on one's own application | 409 `OWN_APPLICATION` (and 404 to read it) | G-6 |
| E5 | A stage head (own stages) adds a round on another stage's job | 404, like an unknown id | §2 |
| E6 | Someone with view but not manage | 403 at the guard (no key); the screen shows the rounds without buttons | §2 |
| E7 | Pick a hidden type for a new round, or change a round to a hidden type | 400 `LIST_ITEM_HIDDEN` (as every list, §3); an unknown type id → 400 `FOREIGN_KEY_VIOLATION` | rule 6 |
| E8 | Edit a round whose type was hidden since, changing only the time | allowed: the round keeps its hidden type | rule 6, G-20 |
| E9 | Interviewer outside the manager's `hr.employees.view` scope, or unknown | 400 `INTERVIEWER_NOT_AVAILABLE` (lead, review: HR's bare 404 read like "application not found"); the same id twice counts once; more than 5 → 400 | rule 1 |
| E10 | 21st round | 409 `INTERVIEW_ROUNDS_FULL` | rule 1 |
| E11 | Two people edit the same round: the second sends the old version | 409 `INTERVIEW_ROUND_CHANGED` with `by` and `at`; nothing written | rule 12 |
| E12 | Same edit / result / cancel pressed twice | the second finds the values already there: 200, no entry | rule 12 |
| E13 | Edit, result or cancel a cancelled round | 409 `INTERVIEW_ROUND_CANCELLED` (cancel again: no-op) | rule 3 |
| E14 | A round id that belongs to another application | 404 | — |
| E15 | Date in the past when adding | allowed (recording a round that already happened); no minimum date in the edit | lead |
| E16 | Result set before the round's time | allowed (HR records what happened; the screen doesn't police the clock) | lead |
| E17 | Application with rounds moved Interview → Offer → Interview | rounds read-only at Offer, editable again at Interview, nothing lost | rule 2 |
| E18 | Rejected with "didn't attend the interview" while a round is Scheduled | the reject works as before; the round stays as it was, read-only | rule 7 |
| E19 | Old data: interview date and place; place only; nothing | one round (date, place); one round (no date, place); none | rule 8 |
| E20 | Retention or Delete now on an application with rounds | rounds and their interviewers deleted in the same transaction; the bare line stays | rule 11 |
| E21 | Round type move up on the first / down on the last | no-op, 200, no entry | rule 6 |
| E22 | Two round types with the same name | allowed (as departments); hidden ones stay listed in Settings | rule 6 |
| E23 | An interviewer leaves the school later | still named on the round (their record stays in HR) | — |

## Time walk

The demo's Interview application, with "today" moving (Cairo):

| Day | What happens | What shows | Actions | Second click |
|---|---|---|---|---|
| Mon 1 Dec | Moved to Interview | Rounds: "No rounds yet" | Add round | — |
| Mon 1 Dec | HR round added for Tue 2 Dec 10:00 AM, Technical for Tue 9 Dec 10:00 AM | Round 1 HR Scheduled, Round 2 Technical Scheduled; list: "Round 1 of 2 · HR, Tue 2 Dec 10:00 AM" | Edit, Result, Cancel on each | Add twice → two rounds (adding is not idempotent; the button is disabled while sending) |
| Tue 2 Dec 11:00 | HR round's time passed, no result yet | Round 1 "Result not recorded" (warning); list still "Round 1 of 2 · HR, Tue 2 Dec" (the next still scheduled) | Result | — |
| Tue 2 Dec 12:00 | Result: Passed | Round 1 Passed; list "Round 2 of 2 · Technical, Tue 9 Dec 10:00 AM" | — | Passed again → no-op |
| Sun 30 Nov → Mon 1 Dec (the 1st) | Nothing depends on the month: rounds are never "this month" lists | — | — | — |
| Tue 9 Dec | Technical cancelled (the applicant asked to move it) and re-added for Wed 10 Dec | Round 2 Technical cancelled (struck, no number), Round 2 Technical Wed 10 Dec; list "Round 2 of 2" | Cancel again → no-op | — |
| Wed 10 Dec | Technical Passed, moved to Offer | Rounds read-only; list line gone (not at Interview) | Back to interview | — |
| Thu 11 Dec | Back to interview, Principal round added | Round 3 Principal | as above | — |
| Wed 31 Dec | Principal "Didn't attend"; rejected with "didn't attend the interview" | Rejected; rounds read-only | Reopen | — |
| 30 Jun next year | Retention deletes the application (6 months after the rejection) | Deleted line; no rounds | — | — |

Also: a round type hidden on 3 Dec stays named on the round of 2 Dec; the job archived after the
decision makes every round read-only.

## Blind scenarios

Not needed — no money and no calculation: the rules are stage gates, a list and a version check,
covered one by one by the edge-case tests above (E1–E23).

## Permissions and scope

- Rounds: add / edit / result / cancel need `recruitment.applications.manage` and `…view` covering
  the job's stage (`PipelineService.lockForWrite`); seen with the application (`…view`). Interviewers
  are read through HR's `EmployeesService.get` (the caller's `hr.employees.view` scope). A reader
  without `hr.employees.view` gets each interviewer's display name only — no employee code (lead,
  2026-12-05, review).
- Round types: `GET` with `recruitment.jobs.view`; `POST` / `PATCH` / move with
  `recruitment.settings.edit`. Whole school.
- No new key. Isolation tests: a stage head with manage on Primary can't add, edit, result or
  cancel a round on a Secondary job's application (404), can't read it (404).

## Audit

| Endpoint | Action | Entry |
|---|---|---|
| `POST /recruitment/applications/:id/rounds` | `recruitment.application.round_add` | the application (reference); type (names), time, place "set", interviewers (count), note "added" |
| `PATCH …/rounds/:roundId` | `recruitment.application.round_update` | changed fields only; place / note as "set" → "changed" |
| `PUT …/rounds/:roundId/result` | `recruitment.application.round_result` | result before → after, with the round's type |
| `POST …/rounds/:roundId/cancel` | `recruitment.application.round_cancel` | cancelled no → yes, with the round's type |
| `POST /recruitment/interview-types` | `recruitment.interview_type.create` | the type (two names) |
| `PATCH /recruitment/interview-types/:id` | `recruitment.interview_type.update` | names / shown |
| `POST /recruitment/interview-types/:id/move` | `recruitment.interview_type.update` | order before → after (both types moved: one entry each) |

No-ops write nothing (equal snapshots). The log never holds the place, the note or interviewer names.

## Notifications

None — no invitation and no reminder (out of scope).

## i18n / RTL

New strings in `recruitment.json` (rounds card, dialog, results, list line), `settings.json` (round
types card), `audit.json` (four application sentences, two type sentences, field labels),
`errors.json` (four codes) — EN and AR, identical key sets. Arabic: verbal nouns in audit sentences
("إضافة جولة مقابلة إلى الطلب {entity}"). Times through `formatDateTime` / `formatTimeOfDay`
(12-hour, Arabic digits as the app does). Logical classes only; the list line is one `bdi`-safe
run.

## Errors and monitoring

4xx: 409 `APPLICATION_NOT_AT_INTERVIEW`, `INTERVIEW_ROUND_CHANGED` (`params.by`, `params.at`),
`INTERVIEW_ROUND_CANCELLED`, `INTERVIEW_ROUNDS_FULL`, `JOB_ARCHIVED`, `APPLICATION_DELETED`,
`OWN_APPLICATION`; 400 `VALIDATION_FAILED`, `LIST_ITEM_HIDDEN`, `FOREIGN_KEY_VIOLATION`; 404 out of
reach. No background work, no outside integration.

## Screens and loading states

- `/recruitment/applications/[id]`: the rounds card (shown at Interview, and in other stages when
  there are rounds); the skeleton spec opens a New application with no rounds, so its skeleton is
  unchanged; the round dialog has no loading state of its own (the type and interviewer pickers ask
  the API as you type).
- `/recruitment/jobs/[id]` Applications tab: the round line under an Interview row's stage.
- `/settings?section=recruitment`: the round types card under the settings form (`DataTable`,
  server-paged, its own skeleton rows), already in the skeleton check as `settings-recruitment`.

## Tests

- Unit (API): `rounds.pure.spec.ts` — numbering, the list line's pick, the write outcomes (version,
  no-op, cancelled), the stage gate; `interview-types` service (move up / down at the ends).
- Unit (web): the round line text, the rounds card (read-only vs manage, "Result not recorded",
  cancelled), the round types card actions; the History words for the new actions.
- API e2e `recruitment-rounds.e2e-spec.ts`: E1–E14, E17, E20, E21, the audit entries (A5), the
  migration's shape through the seed, and the isolation markers (`// isolation: …`) for each id
  route.
- Smoke: `recruitment-applications.ts` — move to Interview, add a round, set Passed (EN desktop,
  AR phone).
- Where they run: CI only on the owner's machine (CONVENTIONS → Where tests run).

## Review

The independent cold review before merge (CONVENTIONS → Review): plan, §12, then the diff; the
owner merges into `dev` (or Claude for him, rule 5) after CI and the screenshots.

## Log entry

- Interview rounds: the Interview stage holds rounds (type from a school list, time, place,
  interviewers, result, note; cancel keeps them), editable only at Interview; the list shows the
  next round. The old single interview date / place became one untyped round. Round types in
  Settings → Recruitment (HR, Technical, Demo lesson, Principal seeded; move up / down).
