# 2026-12-03 — Recruitment: old applications are deleted every night; recruitment settings can be saved

Recruitment plan T7 (`docs/plans/2026-12-03-recruitment-plan.md`). Settings → Recruitment's screen
comes with T13; the rules below are now enforced by the API:

- **§12** — Every night at 03:15, rejected and withdrawn applications whose latest decision is the
  set number of months old (6 by default) are deleted: their CV, answers, notes, ratings and the
  applicant's details go, and a bare line stays (reference, job, how far it got, the outcome, the
  dates, "deleted under the retention rule"). The months are counted on the calendar, and a day the
  month lacks counts as its last (rejected 31 Aug, 6 months → deleted on 29 Feb in a leap year).
  Hired applications and those still in progress are never deleted; a reopened one waits for its
  next decision. A night that is missed is caught up the next night. Each deletion is one Activity
  entry by the System, naming the reference only.
- **§12** — A CV file that can't be deleted (a disk problem) is tried again every night until it goes;
  the application is already cleared meanwhile, and nobody can open the file. The failure is reported.
- **§12** — CV files that belong to no application — what a submission that failed halfway can leave —
  are removed by the same run once they are a day old.
- **§7 / §12** — The recruitment settings (privacy notice in English and Arabic, careers intro, months
  to keep applications, the "prove you're human" check and the two submission limits) can be read by
  anyone with Recruitment and saved by the HR manager (Change recruitment settings); each save is in
  Activity. Saving the notice, or the months (which appear in its text), makes a new notice version,
  so a form open at that moment asks for consent again (G-13). The months are whole numbers 1–36.
