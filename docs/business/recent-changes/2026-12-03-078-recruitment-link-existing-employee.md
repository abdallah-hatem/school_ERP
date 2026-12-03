# 2026-12-03 — Recruitment: a hired applicant already in HR is linked to their existing record

Recruitment plan T6, lead's decision G-24 (`docs/specs/2026-12-03-recruitment.md`). The screen comes
with T12; the rules below are now enforced by the API:

- **§12** — A hired applicant who is already an employee (a former employee, or someone HR added by
  hand) can't get a second employee record: the national ID is taken. The refusal now names that
  employee — only to someone who may see them — so HR can **link the application to them instead**.
- **§12 / §2** — Linking needs "manage applications" and seeing that employee. Only a hired
  application with no employee yet can be linked; an employee is linked to one application at most;
  nobody links their own application.
- **§12** — The application shows its employee record, marked inactive if the employee has left.
  With every hire linked, the job can be archived — before, a returning employee blocked it forever.
- **§9** — Linking records the same "employee record created" entry on the application (its
  reference; the employee's code and names).
