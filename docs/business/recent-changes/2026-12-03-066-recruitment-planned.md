# 2026-12-03 — Recruitment and the careers website (planned)

Owner, 2026-12-03: recruitment (module 15 of the proposal) — HR posts jobs and works through
applications in the ERP; the public applies on a careers portal that is **not part of the ERP** but
the first part of the school's own website, a separate app that reads everything about the school
from the ERP and talks to it only inside the server, with a secret key. It will live at
`<school-domain>/careers`, and at `careers.<school-domain>` until the rest of the website is live.

- **New section §12** (`docs/business/12-recruitment.md`) with the GUESS defaults for the owner and
  the school's HR to confirm: job posts (draft → open → closed → archived, deadline = last day),
  the application form (name, phone, email, optional national ID, PDF/.docx CV up to 5 MB, the job's
  questions, consent), one application per job per email and phone, the stages (new → shortlisted →
  interview → offer → hired / rejected / withdrawn), notes and ratings, bulk reject, hired → a
  pre-filled employee record, rejected and withdrawn applications deleted after 6 months, CVs opened
  only by those who may view applications (each opening recorded).
- **§8** — Recruitment's line now points to §12. §2, §7, §9 and §11 get their recruitment lines when
  the feature is built; until then §12 holds them.
- Nothing is built. Spec `docs/specs/2026-12-03-recruitment.md`, plan
  `docs/plans/2026-12-03-recruitment-plan.md`; the public pages need three mockups first (CLAUDE.md
  rule 9).
