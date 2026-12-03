# 2026-12-03 — Recruitment: jobs close by themselves at their deadline

Recruitment plan T3 (`docs/plans/2026-12-03-recruitment-plan.md`). Enforced by the API:

- **§12** — Every night at 00:05 (Cairo), each open job whose deadline was the day before **or
  earlier** is closed, "at the deadline", as closed at the end of its deadline day (23:59:59 Cairo,
  summer time included). A night the server was down is caught up by the next run, still at the
  deadline day's end (the night summer time starts, the 00:05 run may be skipped; the next night
  closes it the same way). A job already closed by hand is left as it was. HR closing a job by hand
  after its deadline has passed, before the night's run, counts as closed at the deadline too, and
  the other managers are told the same way (lead, 2026-12-03). The Activity log shows one
  "closed" entry by the System per job; running it twice closes nothing twice.
- **§11** — Whoever manages the job (its stage, or the whole school) is told "Maths teacher closed
  at its deadline — 4 applications still in progress", counting every application from New to
  Offer; with none in progress, just the job's title. No applicant is named. It goes away when the
  job is reopened or archived.
