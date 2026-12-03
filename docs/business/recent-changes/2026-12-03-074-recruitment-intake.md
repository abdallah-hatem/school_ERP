# 2026-12-03 — Recruitment: applications are taken in by the ERP

Recruitment plan T4 (`docs/plans/2026-12-03-recruitment-plan.md`). The careers website's route to
it comes with T9; the rules below are now enforced by the API:

- **§12** — An application needs a full name, a phone, an email, the job's required answers (yes /
  no answered yes or no), the consent box and the privacy notice in force; everything wrong is named
  at once. A notice changed while the form was open asks for the consent again.
- **§12** — The CV is a PDF or a Word .docx, judged by what the file is, not its name: a renamed
  program, a Word file with macros, an old .doc and an oversized archive are refused. 5 MB
  (5,242,880 bytes) is accepted, one byte more is not. It is kept privately under a random name.
  A Word CV is also refused when it holds embedded objects or controls, or would fetch anything
  from outside (a remote template, an external picture or frame); links in its text are fine. It is
  always downloaded, named after its reference (`APP-0012.docx`).
- **§12** — One application per job per email and per phone (Egyptian numbers compared in one form:
  `0100…`, `100…`, `+20 100…`, `+20 (0) 100…`, `0020100…`, invisible direction marks ignored). A repeat changes nothing but "applied again" on the
  first one, and gets exactly the answer a new application gets. The checks run in a fixed order —
  the job open, then the fields and the CV, then the repeat — so a repeat can't be told apart.
- **§12** — The deadline day is accepted until 23:59:59 Cairo; a job closed while someone had the
  form open refuses their send. A send that fails leaves no file behind.
- **§9** — A new application is recorded as `recruitment.application.submit`, a repeat as
  `recruitment.application.applied_again`, an opened CV as `recruitment.application.cv_open` — each
  by its reference (`APP-0001`), never the applicant's name.
- **§11** — "New application for <job>" goes to those who manage applications for that job's stage,
  one notification per job per day (a new one once it has been read), naming only the job; never to
  the applicant themselves.
