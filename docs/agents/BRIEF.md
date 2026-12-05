# Brief for every agent that builds or fixes something here

Every builder agent reads this file first. Its own task brief then adds the goal, the decisions
already made, the business sections and plan it works from, and where to save screenshots. Where a
task brief and this file disagree, the task brief wins for that task only.

This file restates as little as possible: the rules live in `CLAUDE.md` and `docs/CONVENTIONS.md`,
and this file says which ones bite an agent and in what order. A new rule goes in the conventions;
add a line here only if agents keep missing it.

## Before you start

- **Read** `CLAUDE.md`, the whole of `docs/CONVENTIONS.md` (above all: Before opening a PR, Plans,
  The PR, Where tests run, Review), `docs/ARCHITECTURE.md` where your task touches it, and the
  business sections, spec and plan your task brief names. Use the `building-backends` /
  `building-frontends` skills for the code.
- **Work in your own git worktree**, on a branch cut from the latest `origin/dev`: `feature/`,
  `fix/` or `chore/<name>` (CONVENTIONS → Branches).
- **Commits** are authored `Abdallah <ahkortam@gmail.com>` (check `git config user.email` before
  the first one) and end with the `Co-Authored-By: Claude …` line. Never `--no-verify`.

## While you build

- **Code rules** you will be checked on (CONVENTIONS has each one and the guard that fails CI):
  - every write is audited;
  - EN and AR keys match;
  - logical RTL classes;
  - 12-hour times through the shared formatter;
  - the server pages, searches, filters and sorts lists;
  - shared components for inputs, tables, search boxes and pickers;
  - new screens get loading skeletons registered in the skeleton check;
  - the careers site reads the ERP only through `readErpAnswer`, and v1 of that contract only grows.
- **A new rule you add gets its guard in the same PR** (CONVENTIONS → Frontend rules and their
  guards; the skills' `enforcement.md`).
- **Tests:**
  - every planned edge case gets a test named after it;
  - refusal tests assert the exact status, with a positive control;
  - smoke specs create their own data on every run;
  - every API e2e file deletes what it made and calls `cleanUpSideEffects()` (the row guard fails
    it otherwise).

## Tests run on CI only (the owner's machine)

- **Locally, only** `pnpm lint`, `pnpm typecheck` and `pnpm ci:local`. No unit, API e2e or smoke
  suites, not even one file "to check". A marker file makes the e2e and smoke setups refuse to start
  anyway.
- **Fix failures from CI's logs** (`gh run view <id> --log-failed`) and push again.
- **You own CI to green on your final commit.** Wait in the foreground with an `until gh pr checks
  …; do sleep 60; done` loop (each call under ~170 s); background waits get killed. Hand back only
  when no check is pending and all pass, or with the failure explained.

## Screens

Every new or changed screen gets screenshots before you report:
- **Which:** EN desktop 1440 and AR phone 390, plus the loading state where there is one.
- **How:** a short headless capture script against your own throwaway stack, not the smoke suite.
  The stack is your own Postgres container and database, on free ports you pick.
- **Where:** save them in the folder your task brief names.
- **Then:** look at each one yourself for overflow, RTL, empty areas and anything unfinished, and fix
  what is off.

## Never touch

- the owner's local app: ports 3000–3002 and 4100, and the `school-erp-db` container;
- `docs/BUILD_LOG.md`: your PR body carries a "Log entry" section instead;
- merging: you open the PR and stop;
- the `testing`, `production` and `demo` branches.

**Docker:** start it with `open -a Docker` if it's off. Remove only your own containers and volumes,
and stop your servers by PID or by port listener, never `pkill node`.

## Before your final push

1. Merge the latest `origin/dev` into your branch and resolve conflicts there. When your migration
   timestamp or recent-changes number collides with one already on `dev`, rename yours.
2. Open the PR into `dev`. Its body follows CONVENTIONS → The PR:
   - the `Plan:` line;
   - what was built;
   - the tests;
   - departures from the plan;
   - a "Log entry" section;
   - the `🤖 Generated with Claude Code` footer.

## Report back

- the PR URL and final commit SHA;
- CI per job on that commit;
- screenshot paths;
- departures and open questions;
- confirmation that your stack is down: servers stopped, your containers removed, the owner's ports
  untouched.
