# 2026-12-03 — Recruitment: job posts work in the API

Recruitment plan T2 (`docs/plans/2026-12-03-recruitment-plan.md`). The screens come with T10; the
rules below are now enforced by the API:

- **§12** — A job post is created as a draft, edited, published (both titles, the department, the
  employment type and a description in one language at least; a deadline of today or later),
  closed, reopened (with a deadline of today or later, or none), archived and copied. Pressing the
  same button twice does it once. A button pressed on a screen that was out of date (the job was
  closed or published by someone else meanwhile) is refused, saying who changed it and when.
- **§12** — The deadline is the last day: the job takes applications until 23:59:59 Cairo that day
  (summer time included) and counts as closed at the end of that day, even before the nightly close
  has run. Closing it by hand after midnight keeps that time.
- **§12** — Archiving is refused while any application is still in progress or any hired applicant
  has no employee record, with how many; an archived job can't be edited, reopened or deleted. Only a
  draft can be deleted. Any job can be copied as a new draft without its deadline or applications;
  a stage, department or job title hidden since is left empty on the copy for HR to choose again.
  An Open job past its deadline must be closed before it can be archived.
- **§12** — Once a job has an application, its questions can't be added, removed, reordered, retyped
  or made required / optional; their wording can still be corrected.
- **§12** — A new job (or a changed stage, department or job title) can't pick a hidden one; one
  kept since it was hidden stays.
- **§2** — A stage head sees only the jobs of their stages, "also teaches in" included; a job with no
  stage only those who see the whole school. A job outside someone's reach answers "not found".
