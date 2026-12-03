# 2026-12-03 — Recruitment: the application pipeline works in the API

Recruitment plan T5 (`docs/plans/2026-12-03-recruitment-plan.md`). The screens come with T11; the
rules below are now enforced by the API:

- **§12** — An application moves New → Shortlisted → Interview → Offer → Hired, one step forward or
  back (Hired → Offer only while no employee record exists); anything else is refused. It can be
  rejected (with a reason; "other" needs a note) or marked withdrawn from New to Offer, and reopened
  to the stage it left. Reaching Hired, Rejected or Withdrawn sets "decided at"; leaving it clears it.
- **§12** — Pressing the same button twice does it once. If someone else moved the application since
  the screen loaded, the action is refused, saying who moved it, to which stage and when.
- **§12** — Up to 200 applications can be rejected at once with one reason: a bigger selection is
  refused; ones already rejected are skipped; if any other was hired, withdrawn or moved since the
  list loaded, or the person's own application is in it, none is rejected.
- **§12** — Notes are added and never edited or deleted; each person gives and changes (or clears)
  their own 1–5 stars, and the application shows the average and each person's stars.
- **§12** — Delete now (HR manager) deletes a rejected or withdrawn application at once with its
  reason; the reason shows on the deleted line. It also works on an archived job (privacy request) —
  the one exception to an archived job being read-only.
- **§12** — At Interview, a new date and time or place can be saved; the same values change nothing.
- **§12 / §2** — A person's own application (their linked employee's email or phone) is left out of
  their lists, counts, searches and Activity; opening it is "not found" and acting on it is refused.
  A deleted application, which keeps no email or phone, is nobody's own.
- **§11** — The "new application" notification item is marked done, with who did it, when the
  application leaves New.
