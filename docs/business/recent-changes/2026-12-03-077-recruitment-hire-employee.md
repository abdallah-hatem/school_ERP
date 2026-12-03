# 2026-12-03 — Recruitment: a hired applicant's employee record is created from the application

Recruitment plan T6 (`docs/plans/2026-12-03-recruitment-plan.md`). The screen comes with T12; the
rules below are now enforced by the API:

- **§12** — A hired application without an employee record offers **Create employee record**,
  always (no waiting for a start day). It needs both "manage applications" and Add employees.
- **§12** — The Add employee form is filled in from the application — the name in the field of its
  script (Arabic letters → the Arabic name, else the English name), phone, email, national ID — and
  from the job: its stage, department and job title (each only while still shown in its list; a job
  with no job title leaves it to HR, as it is required) and the work system.
- **§12 / §3** — Saving creates the employee with all of §3's rules (the hire date can't be in the
  future, a national ID already used is refused, …) and links it to the application, together: a
  refusal leaves nothing — no employee, no link. A second save is refused ("already created") and
  two saves at the same moment make one employee.
- **§12** — The application then shows its employee record (code and name), and Back to offer is
  refused. Archiving the job is refused until every hired application has its record.
- **§12 / §2** — Nobody creates an employee record from their own application.
- **§9** — Saving records the employee's own "employee created" entry and the application's
  "employee record created" entry (the application's reference; the employee's code and names).
