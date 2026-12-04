# 2026-12-04 — Recruitment: the careers website's application form

Recruitment plan T18 (`docs/plans/2026-12-03-recruitment-plan.md`) — the form people outside the
school apply with, at `/<lang>/careers/<job>/apply`:

- **§12** — The form's fields, the job's questions and the consent with its link to the privacy
  notice are now on the website; the file picker refuses another kind of file or one over 5 MB at
  once, saying why.
- **§12** — After sending: the on-screen confirmation only, no reference number.
- **§12** — Whatever goes wrong, what the applicant typed stays on the page (a wrong field, the job
  closed meanwhile, the privacy notice changed, too many tries, a form left open over 2 hours, the
  ERP unreachable), each with its own message.
- **§12** — The spam protection is enforced on the website: 60 an hour per internet address and 3
  per address and email (the two settings), the hidden trap field, the 3-second and 2-hour check.
  An outage, or a privacy notice the school changed meanwhile, uses up no tries (G-25); one press
  of Send stores one application (G-26), and nothing can be changed while it is on its way.
