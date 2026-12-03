# 2026-12-03 — Recruitment: an outage uses up no tries; a double send stores one application

Recruitment plan T16 follow-ups (`docs/plans/2026-12-03-recruitment-plan.md`), decided by the lead:

- **§12** (G-25) — When the ERP is down or busy, an application the website couldn't hand over
  doesn't count towards the website's limits (60 an hour per address, 3 per address and email, the
  total). Refusals for the applicant's own reason (a wrong field, a closed job, a file too large)
  still count.
- **§12** (G-26) — Each press of Submit carries its own reference; the ERP stores it with the
  application and answers a repeat with the same confirmation, so a double click or the website's
  retry after a slow answer stores one application — or, for someone who had already applied,
  counts "applied again" once. A repeat is not recorded again in the activity log (§9).
