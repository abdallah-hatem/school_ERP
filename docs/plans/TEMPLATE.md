# Plan — <feature> (YYYY-MM-DD)

Copy this file to `docs/plans/YYYY-MM-DD-<feature>-plan.md` and merge it, or put it in the same PR,
**before** any code; the PR body names it (`Plan: docs/plans/<file>.md`). Replace each line of guidance with the
real content. Keep every heading: one that doesn't apply says "not needed — <reason>".
`pnpm plans:check` fails on a missing or empty heading. Rules: `docs/CONVENTIONS.md` → Plans.

## Spec

Link the spec (`docs/specs/YYYY-MM-DD-<feature>.md`) and the business section(s) (§ in
`docs/BUSINESS_LOGIC.md`), and say what changes in the business doc.

## Scope / out of scope

What this feature does, and what it deliberately leaves for later.

## Design

Mockups in `design/mockups/` if the layout or navigation changes (three options, AR + EN, phone +
desktop, the owner's pick — CONVENTIONS → Design changes); else "none — follows existing screens".

## Tasks

Each task with its class (`logic` / `ui` / `surface`) and what it depends on, e.g.
`| T1 | <task> | logic | — |`.

## Edge cases

For the logic tasks: each case with its expected outcome and its source (spec, §, owner decision).

## Time walk

One record's life with "today" moving: created → decided early → next period starts → ended →
cancelled or undone, with the boundary days (the 1st, the last day of the month, the day before).
At each step: what shows as current, which actions appear, what a second click does.

## Blind scenarios

Required when the feature touches business rules or money: `docs/specs/YYYY-MM-DD-<feature>-scenarios.md`,
written blind from the spec and business docs; every scenario becomes a test named after it.
Otherwise "not needed — <reason>".

## Permissions and scope

Who may do what (permission keys, new or existing), and the stage or team scope of each.

## Audit

Every write endpoint and its action name (`<module>.<record>.<verb>`), or `@NotAudited` with the reason.

## Notifications

Who is told what, and when — or "none".

## i18n / RTL

New strings in both `en` and `ar`, Arabic wording to check, anything direction-sensitive.

## Errors and monitoring

Per CONVENTIONS → Errors: which refusals are 4xx with which codes, background work through the job
runner or the outbox, any new outside integration.

## Screens and loading states

New or changed routes, their skeletons, and each new route registered in the skeleton shape check
(`apps/web/e2e/support/skeletons.ts`). Lists are paged, searched and filtered on the server.

## Tests

Per class: unit, API e2e, smoke specs, and the blind scenarios' tests — and where they run
(CONVENTIONS → Where tests run: CI only on the owner's machine).

## Review

The independent cold review before merge (CONVENTIONS → Review), and who approves.

## Log entry

Two or three lines for the build log once it's merged: what changed, decisions taken, what's left.
