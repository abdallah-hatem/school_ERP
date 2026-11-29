# 2026-11-29 — A leaver is paid for the month they still worked in

Lead, 2026-11-29 (time-walk blocker B2; the owner approved fixing it): a month's payroll run used to
take the employees active on the day it was created or recalculated, so someone who worked all of
May and was deactivated on 2 June, with May still a draft, dropped out of May at approval and was
never paid for it.

- **Payroll (§6):** a month's run has a line for every employee active on **any day** of the month —
  hired on or before its last day, and still active or deactivated on or after its first day. Create,
  Recalculate and Approve all use it. Full month's salary, no pro-rata (GUESS stays). A leaver's line
  shows "Left <date>" under the name; adjustments work on it as on any line.
- **Reactivation (GUESS, gap 2):** only the last deactivation day is kept, so a reactivated employee
  counts in every month from their hire date — including a draft month they were away for all of.
- **Lateness (§5):** a month's list includes the leavers in that month's run; their minutes can be
  entered. Other months stay refused for them.
- **Penalties (§4):** a deactivated employee can get a penalty dated on or before the day they were
  deactivated; later dates stay refused.
- **Employees (§3, review of B2):** deactivating asks for the **last working day** — today by
  default, the contract's last day from "To deactivate"; on or before today, on or after the hire
  date — an approved month is allowed (it never changes). It is the deactivation day the payroll rule reads,
  so a late click doesn't pay the next month. The demo seed's two inactive employees left before its
  history months, so its runs are unchanged.
- **Penalties for leavers on screen (§4):** the Record a penalty picker and the leaver's profile offer
  them (dated up to their last working day, in an open month).
- **Not covered yet:** correcting an approved month for a leaver (they have no later line to adjust).
