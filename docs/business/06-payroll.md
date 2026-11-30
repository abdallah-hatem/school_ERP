# §6 Payroll

The client's regulations don't define how salaries are calculated. For the demo, payroll is the
**basic salary adjusted for work system, minus deductions, plus or minus one-off adjustments**
(owner's decision, 2026-11-17).

Who sees payroll amounts (each line's money, payslips, the bank sheet) and the run totals, and whose
lines each role sees: §2 Roles (enforced, P4).

## The monthly run

- **DECIDED** — One payroll run per month. It is **draft** until approved.
- **DECIDED** (lead, 2026-11-29, B2; owner approved the fix) — A month's run has a line for every
  employee who was **active on any day of that month**: hired on or before its last day, and either
  still active or deactivated on or after its first day. Creating, **Recalculate** and **Approve** all
  use this rule, whenever they happen — so a leaver whose month is still a draft (e.g. worked all of
  May, deactivated 2 June, May not yet approved) is paid for it in full, and a run created after the
  month still has them. Employees deactivated before the month started, and employees hired after it
  ended, are not in it. The days are the school's own calendar days; the day of deactivation is the
  employee's **last working day**, chosen when deactivating (today by default, backdated to as early
  as the hire date, even into an approved month, §3) — so a late click (contract ended 31 May,
  deactivated on 2 June or after May's approval) doesn't pay June. An approved month never changes;
  its run may then say "Left 31 May" on the line.
- **DECIDED** — **Recalculate** rebuilds every line of a draft run from the current employees,
  penalties, lateness, adjustments and settings, by the rule above: an employee newly in the month
  (hired in it, or reactivated) is added; one no longer in it (e.g. their hire date was corrected to
  after the month) is removed.
- **GUESS** (lead, 2026-11-29, gap 2) — The record keeps only the **last** deactivation day, and
  reactivating clears it (§3). So a reactivated employee counts as active in every month from their
  hire date: someone inactive all of a draft month and reactivated before it is recalculated or
  approved gets a full line for it. Accepted; no status history is kept.
- **GUESS** (2026-11-29) — An inactive employee with no deactivation day (deactivated before the day
  was kept, 2026-11-21) is in no new run.
- **DECIDED** (lead, 2026-11-29, gaps 3 and 4) — A leaver in a draft month is like anyone else on it:
  their line shows normally with "Left <date>" under the name (only on the run of the month they left
  in or after it — an older run of someone who left later says nothing); adjustments can be added and removed;
  their lateness for that month can be entered (§5) and penalties dated on or before the day they
  were deactivated can be recorded (§4). Correcting an approved month for a leaver is not covered
  yet (corrections go into a later month's adjustments, and a leaver has no later line).
- **DECIDED** — **Approve** first recalculates every line one last time (so a penalty approved or
  cancelled, or a setting changed, since the last recalculate is included), then locks the run, its
  penalties, lateness and adjustments. An approved run
  is never edited or deleted; corrections go into the next month as adjustments.
- **DECIDED** — A month can't be approved while it still has **pending** penalties — waiting at
  either step, the stage review or HR (owner, 2026-11-21, §4).
- **DECIDED** (demo dry run, 2026-11-18) — A draft run says when the **HR rules** it is calculated
  from (the lateness rule and the payroll rule, §5, §7) changed after its last calculation, and
  offers **Recalculate**. The penalty repetition window doesn't count: it sets a penalty's level when
  the penalty is recorded, not the run.
- **DECIDED** (owner, 2026-11-20) — A draft run also says "Penalties changed since the last
  calculation" and offers **Recalculate** when approving a backdated penalty moved approved
  penalties dated in its month up a level after the run was last calculated (§4), so their new
  deductions are applied.
- **GUESS** (2026-11-18, §2) — Adding or removing an **adjustment** needs the "Adjust payroll"
  permission (System admin, HR manager, HR officer). Without it, a draft's adjustments can be
  opened and read but not changed, and the screen says why.
- **DECIDED** (owner, 2026-11-23) — **Separation of duties.** Nobody adds or removes an adjustment
  on **their own line** (the employee their account is linked to): "You can't add or remove an
  adjustment on your own payroll line. Ask someone else." Nobody **approves** a month in which they
  adjusted their own line (possible only for an adjustment made before their account was linked to
  that employee): "You adjusted your own line in this month's payroll, so someone else must approve
  it." That is the whole rule: whoever **created** the run may still approve it, as long as they made
  no adjustment on their own line. Each adjustment keeps who added it.
- **DECIDED** (owner, 2026-11-23, part of "fix all") — **Nobody changes their own pay** by any other
  door either: on their own employee record, not the basic salary, work system, insurance (status,
  number, registration date, insured salary) or bank details; and not their own lateness minutes.
  "You can't change your own pay, insurance or lateness. Ask someone else." Their own row sent back
  unchanged (the lateness screen saves the whole month) is fine.
- **DECIDED** (owner, 2026-11-23, separation of duties) — **Acting on pay needs a linked account.**
  Someone who isn't a System admin adjusts or approves payroll, changes a salary or other pay field,
  changes lateness minutes, or reviews, approves, rejects or cancels a penalty only once their
  account is linked to their employee record ("Link your account to your employee record first. Ask
  a System admin.") — otherwise "your own line" can't be told apart. An HR manager or HR officer must
  be linked. A System admin is the exception (they link accounts, and may unlink themselves); that is
  the rule's limit: an unlinked System admin could adjust a line that is theirs, and approving
  catches it only once they are linked to it. Every link change is in the activity log, by name,
  before and after.
- **DECIDED** (2026-11-23) — The draft's **pending penalties** count shown to someone who sees only
  some lines (their stage or team) counts only those employees' penalties; the month's approval still
  waits for every pending penalty of the school.
- **DECIDED** (owner, 2026-11-18) — Anyone who may view a run also sees the HR rules behind it (day
  divisor, part-time percentages, the lateness rule, the penalty repetition window), so the
  Principal and the Accountant see them without the right to see HR settings. No salary comes with
  them. A run keeps no copy of the rules, so these are today's: on a draft they are what the next
  calculation uses; on an approved run they are shown as the current rules, which may differ from
  the ones it was approved with. "Edit in settings" shows only to those who may see HR settings.

## Calculating a line

1. **Salary for the month** = basic salary × work-system percentage:
   full-time 100%, part-time 4 days 80%, 3 days 60%, 2 days 40%. (DECIDED: the client's part-time
   rule; the percentages are settings.)
2. **Day value** = salary for the month ÷ **30**. (GUESS: the divisor is a setting.)
3. **Penalty deductions** = for the approved deducting penalties dated in the month:
   `round(total days × salary for the month ÷ divisor)` (day deductions and investigations with
   days, priced once) + each % penalty's `round(base × percent ÷ 100)` (base: the line's salary for
   the month or basic salary) + each fixed amount. (GUESS, spec 2026-11-25) A fixed amount is a fine
   and is **not** scaled for part-timers (**DECIDED**, owner 2026-11-26, Q8).
4. **Lateness deductions** = days from the month's lateness minutes (§5) × day value.
5. **Adjustments** = sum of the month's one-off additions (e.g. overtime, exam bonus) minus one-off
   deductions, each with a required reason.
6. **Net** = salary for the month − penalty deductions − lateness deductions + adjustments.

- **DECIDED** — Money is in EGP, kept to the piastre. Each amount is rounded to the nearest piastre,
  half up, after multiplying.
- **GUESS** — The day value is **not** rounded on its own: a deduction is `round(days × salary for
  the month ÷ divisor)`. The salary for the month is rounded first. The payslip shows the day value
  rounded for display only.
- **DECIDED** — Each line keeps a **snapshot** of the employee's code, names, national ID,
  department, basic salary, work system and **payment method** (Bank or Cash, §3; owner 2026-11-30)
  at calculation. Editing an employee later never changes an approved run.
- **DECIDED** (owner, 2026-11-30) — The payment method is retaken at every calculation, approval
  included: an employee switched while the month is a draft is paid the new way once it is
  recalculated or approved; switched after approval, the approved month's split, bank sheet and cash
  list never change and the next month follows the new method. A leaver keeps the method of their
  last calculation on their last month's line. **GUESS** (lead decision 5) — no "changed since the
  last calculation" notice for a switch: approval recalculates anyway. **GUESS** (lead decision 16)
  — a month Accounting returns to HR retakes the methods at its next calculation, like any draft.
  **DECIDED** (lead decision 3) — lines of runs approved before the payment method existed count as
  Bank, so their bank sheet is as it always was.
  It also keeps the employee's **social insurance** (status and insured salary), retaken at
  approval: accounting works the month's taxes out from it (§10), not from today's record.
- **GUESS** (spec 2026-11-25) — A % uses the **salary on the month's payroll line** at its last
  calculation (approval recalculates first): the salary when the month is approved, like day
  deductions. A penalty stores the percent, never money.
- **GUESS** — Net never goes below 0. If deductions exceed the salary, net is 0 and the line is
  flagged for review ("Deductions exceed this month's pay — net set to 0") — only when the net
  would go **below** 0 after everything, adjustments included; a net of exactly 0 isn't flagged
  (GUESS, Q3). **DECIDED** (owner, 2026-11-26): no monthly cap on penalty deductions (§4); what
  the floor leaves undeducted is **written off** for that month, never carried forward, and the
  payslip shows "Not deducted (pay too low): X" (**DECIDED**, owner 2026-11-26, Q4).
- **GUESS** (Q6, 2026-11-26) — A draft whose month has a penalty approved, cancelled or moved up a
  level after its last calculation says "Penalties changed since the last calculation".
- **GUESS** (Q15, 2026-11-26) — A month Accounting returns to HR is re-priced at its next calculation
  (from the line's salary then), like any draft: it has reopened.
- **GUESS** (Q9, 2026-11-26) — A line seen without salary access lists its deducting penalties by
  kind ("2 penalties: 0.5 day, 5%"), no money, and without the net-floored flag.
- **GUESS** — No pro-rata for employees who join or leave mid-month in the demo (OPEN for later):
  a month's line is the full month's salary, whatever day they joined or left (B2, 2026-11-29).
- **DECIDED** — A line is flagged **needs review** when it has a flag (net floored at 0) or the
  employee has pending penalties in the month.

## Outputs

- **DECIDED** — **Payslip** per employee for an approved run, printable, in Arabic or English: salary,
  each penalty with its level and action ("Deduct 0.5 day", "Deduct 10% of the salary for the
  month", "Deduct EGP 200", or the action's name), lateness, adjustments, net. Penalties that cost
  nothing (notice, warning, raise-related…) are listed with amount 0 so the employee sees them.
  Lateness shows the grace minutes taken off (§5): "130 minutes − 30 minutes grace = 100 minutes =
  0.75 day". Each line keeps the grace of its calculation; a line calculated before 2026-11-18
  shows the minutes alone until it is recalculated.
- **DECIDED** — A day penalty's amount on the payslip is its share of the line's day-priced
  deduction, by its days; a % or fixed penalty shows its own amount. **GUESS** (Q14, 2026-11-26) —
  the day shares are split by the largest remainder, so they always add up to the line exactly — on
  runs calculated from 2026-11-26. **An approved payslip never changes**: runs last calculated before
  keep the half-up shares they always showed (review 2026-11-26).
- **GUESS** (review 2026-11-26) — A line's penalty deduction is stored up to EGP 21,474,836.47 (the
  column's limit); a salary is at most EGP 1,000,000, so such a line is net 0 and flagged long before.
- **GUESS** (review 2026-11-26) — Without salary access, "flagged" (the filter and the count)
  means pending penalties only: the net-floored flag would give the pay away.
- **GUESS** (Q12, Q13, 2026-11-26) — A deducting penalty's payslip label adds the action's own name
  when it isn't the effect's default ("Deduct EGP 200 (Late uniform fine)"); a % of the basic salary
  names the base ("Deduct 10% of the basic salary (12,345.67)").
- **GUESS** — An adjustment for an employee who is no longer in the run (at the last calculation they
  were not active on any day of the month — e.g. their hire date was moved past its end) stays
  recorded but doesn't count, and is shown as "not applied".
- **DECIDED** — **Dashboard:** active headcount (by stage), the current month's payroll run (status
  and net, or none yet), and this month's penalties (pending and approved, by violation date).
- **DECIDED** (owner, 2026-11-21) — **Dashboard charts** (System admin only to start with, §2): the
  net of each approved month; headcount by stage with joiners (hire date) and leavers (the day they
  were deactivated) per month; approved penalties by violation month, stacked by kind (notice &
  warning, pay deductions, other), with the minutes late per month; and the newest month accounting
  has worked out (§10) split into net, social insurance, income tax with the martyrs' fund, and
  penalty and lateness deductions, each as a share of their sum, with that share for the six newest
  such months. Over the last 6 or 12 months (phones open on 6). Under two approved months the trend
  charts say "Charts appear after two approved months"; the snapshots still show.
- **DECIDED** — Approving a run announces it (`payroll approved`, with the totals) once the
  approval is saved. Accounting works out the month's insurance share, income tax, martyrs' fund
  and gross from it (§10); HR payroll itself ends at the net.
- **DECIDED** — **Bank sheet** export of an approved run (Excel): its **Bank** lines only (owner,
  2026-11-30) — employee code, name, national ID, bank, account number, IBAN, net, then a **Total**
  row: the sum of their nets, the run's **bank total** (= the run's net only when nobody is paid in
  cash, as on runs approved before 2026-11-30). Its export needs every salary (§2), which covers the
  bank details (§3).
- **GUESS** (demo dry run, 2026-11-18; kept, lead decision 4) — The bank details are the ones on the
  employee's record when the sheet is exported (the account the money goes to now), not a copy taken
  at approval; an employee with none on file now (switched to Cash and cleared since) has empty
  cells. A line of 0.00 is listed as before (lead decision 6).
- **DECIDED** (owner, 2026-11-30) — **Cash list** of an approved run, to print (A4, from a phone too)
  or export (Excel), in Arabic or English: its **Cash** lines in code order like the bank sheet —
  employee code, name, department, net, an empty **Signature** and an empty **Received on** for the
  employee to fill on paper — then a **Total** row, the run's **cash total**. A line of 0.00 is
  listed (lead decision 6: the signature confirms nothing was paid). Same access as the bank sheet
  (lead decision 12; like the bank sheet, exporting it isn't in the activity log). Bank total + cash
  total = the run's net, to the piastre.
- **DECIDED** (lead decision 7) — An approved run with no Bank line (or no Cash line) offers no bank
  sheet (or cash list): the button is disabled and the page says why ("No cash-paid employees this
  month."); never an empty file. A run with no line at all says it once ("Nobody is in this month,
  so there is no bank sheet and no cash list."); a draft says both wait for approval, in text on
  the page (a phone shows no tooltip). **GUESS** (review of #335) — so an approved run with **no
  lines** now gets "nothing to export" from the bank sheet, where it used to give a sheet with only
  its Total row (0.00).
- **GUESS** (review of #335) — Someone who holds the export permission but not every salary sees no
  bank sheet or cash list buttons: both exports list salaries, and the API would refuse them.
- **DECIDED** (owner, 2026-11-30) — The run page shows each line's method (a small "Bank" / "Cash"
  beside the department), filters the lines by it (the API filters), and splits the **Net to pay**
  tile into one fact per bullet: additions, the bank total, the cash total. (Every tile with
  several facts lists them one per bullet — Employees, Deductions & penalties too; owner, review of
  #335.) **DECIDED** (lead
  decision 8) — all three only for someone who sees the pay of every line they see: with few cash
  employees the cash total gives their pay away, so the principal sees the run's net, not its split.
  The approval announcement, the dashboard and accounting don't carry the split (lead decision 13).
- **DECIDED** (lead decision 14) — The payslip says **Paid by: Bank / Cash** (salary viewers only,
  like its amounts).
- **Planned** — allowances, the annual raise, the exam bonus rules, loans.
- **DECIDED** — Salaries are **net, grossed up** (owner, 2026-11-17): the employee's
  social-insurance share, income tax and the martyrs' fund are not deducted here — the school pays
  them on top, and accounting works them out when the month is approved (owner, 2026-11-18; §10).
- **Planned** (owner of payroll: Tamer) — **bank transfer** of net pay using the employee's bank
  account. The employee fields exist (§3, 2026-11-18).
