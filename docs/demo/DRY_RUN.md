# Running a dry run

The process is in `docs/CONVENTIONS.md` → Demo dry run. These are the commands. Run from the repo
root with Docker running.

## 1. Copy the database

```bash
docker start school-erp-db
docker exec school-erp-db dropdb -U postgres --if-exists school_erp_dryrun
docker exec school-erp-db createdb -U postgres -T school_erp school_erp_dryrun
```

`createdb -T` needs no open connections to the source database: stop any API that uses
`school_erp` first.

## 1b. Seeding for a date

The seed's demo data follows the day it runs on (`apps/api/prisma/seed/data/calendar.ts`) — the
school's day, on Cairo time (`SCHOOL_TIME_ZONE`), not the machine's: between midnight and 02:00 Cairo
a UTC server is still on the day before, and the seed uses the Cairo day.

- **The demo month is the current month** — its lateness, penalties in every status and the DRAFT
  run — and **the six months before it are approved** (the dashboard charts). On the **1st–3rd** of a
  month there are too few days for the demo's penalties, so the demo month is **last month** (and
  this month shows "No run yet" until the 4th). Seed for the 4th or later (`SEED_TODAY`) or present
  after the 3rd. **1–3 June** adds a catch: the demo month (May) is in last contract year and today in
  the new one, and §4 counts repeats per contract year, so the script's "keep today's date → the
  preview shows the repeat level" step shows level 1. The seed doesn't work around it (May is the only
  month with room for the demo then); don't demo on 1–3 June with a database seeded then.
- **No future dates.** Its penalties keep their spread over the 2nd–16th once those days are past;
  earlier in the month they are squeezed, in the same order, into the days before today. Today is
  left free (a penalty recorded "today" in the demo never meets a seeded one) — except on the 4th,
  the first day there is room, when the last three (Mostafa's two pending ones and EMP-0014's third
  Unexcused absence) sit on today.
  The script's steps keep what they need: three repeats on separate days, a same-day pair, a free
  day for the backdated step.
- **`SEED_TODAY=YYYY-MM-DD`** seeds for another day — a planned demo date. Seed the demo database a
  day or two before the demo with the demo day, e.g.
  `SEED_TODAY=2026-12-20 pnpm --filter api db:seed`. Until that day arrives, some penalties may be
  dated after the real today (the app itself would refuse such a date when typed in).
- **Running the seed again** in the same period (same demo month) creates nothing, and never takes a
  penalty recorded in the demo (e.g. the backdated one) for one of its own. A database seeded for
  **another month** — any payroll run, lateness or penalty before the six approved months or after
  the demo month — is **refused before any write**, with a message saying whether it was seeded for
  an earlier month or a later date. The seed never moves an old demo forward, because the old demo
  month's penalties would push the new month's repeat levels past the script's. One exception: on the
  1st–3rd (the demo month is last month), a run, lateness or penalty the school made in the current
  month during the demo is left alone and doesn't stop a re-run. Otherwise, seed a fresh database:

```bash
docker exec school-erp-db dropdb -U postgres --if-exists school_erp_demo
docker exec school-erp-db createdb -U postgres school_erp_demo
cd apps/api && export DATABASE_URL="postgresql://postgres:postgres@localhost:5442/school_erp_demo?schema=public"
pnpm exec prisma migrate deploy
SEED_ADMIN_PASSWORD='<at least 12 characters>' SEED_TODAY=2026-12-20 pnpm exec ts-node --transpile-only prisma/seed/index.ts
```

The seed's last line names the day and the demo month it used (`seed: done ({… "today":…,
"month":…})`).

## 2. Build and start the app on the copy

```bash
pnpm install
pnpm --filter @school-erp/shared build
pnpm --filter api exec nest build
(cd apps/web && BASE_URL="http://localhost:4301" pnpm exec next build)
```

API on port 4301 (use your own `JWT_ACCESS_SECRET`; the uploads folder holds the school's logo):

```bash
cd apps/api && env NODE_ENV=development PORT=4301 DATABASE_URL="postgresql://postgres:postgres@localhost:5442/school_erp_dryrun?schema=public" CORS_ORIGIN="http://localhost:4300" UPLOADS_DIR="$PWD/uploads" JWT_ACCESS_SECRET="$(openssl rand -hex 24)" COOKIE_SECURE=false node dist/main.js
```

Web on port 4300 (second terminal):

```bash
cd apps/web && env BASE_URL="http://localhost:4301" PORT=4300 node node_modules/next/dist/bin/next start --port 4300
```

Open http://localhost:4300/ar and sign in with the login in `CREDENTIALS.local.md` (git-ignored).

## 2b. Release check: accounts acting on pay with no employee record

Since 2026-11-23 (security review), an account that isn't a System admin can't adjust or approve
payroll, enter lateness, review, approve or cancel penalties, or change pay fields until it is
linked to its employee record (§6). List the accounts to link before the release, read-only, on the
copy:

```bash
cd apps/api && env DATABASE_URL="postgresql://postgres:postgres@localhost:5442/school_erp_dryrun?schema=public" \
  pnpm exec ts-node --transpile-only prisma/checks/unlinked-pay-accounts.ts
```

It prints each account's name and email with the permissions concerned, and exits 1 when there is
any. That is personal data: run it on the copy, keep the output to yourself, and don't paste it into
a PR, chat or ticket — say only how many accounts were linked. Link each one
(Users → the account → "Who is this person in HR?", as a System admin), then run it against the
school's database right after the release too. Record the result in the dry run's notes.

## 3. Walk the script

Follow `docs/demo/DEMO_SCRIPT.md`: Arabic first, then English, then phone width (browser device
mode, 375–390 px). Check every ✔ by hand. Write findings as you go.

## 4. Clean up

Stop both servers (Ctrl+C), then:

```bash
docker exec school-erp-db dropdb -U postgres school_erp_dryrun
```

## 5. Record it

Add `docs/demo/dry-runs/YYYY-MM-DD.md` (copy the previous one as a template) and turn each
finding into a ticket or a `docs/BUILD_LOG.md` → Next up item marked **must fix** or **later**.
