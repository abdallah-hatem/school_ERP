# 2026-11-30 — Some employees are paid in cash

Owner, 2026-11-30: the school pays some staff in cash. Until now payroll assumed everyone was paid by
bank, and the bank sheet listed every line (empty cells where no account was on file). The gaps the
blind scenarios found were settled by the lead the same day (decisions 1–17).

- **Employees (§3):** each employee has a **payment method**, **Bank** or **Cash** (Cheque may come
  later). Required on the form, Bank by default. A Bank employee needs an **account number or an
  IBAN**: saving without one — or clearing the last one while staying Bank — is refused. Choosing
  Cash keeps the bank details on file (GUESS, decision 2). It is salary-type: whoever can't see the
  salary neither sees nor changes it, the activity log says "changed" without the values, and nobody
  changes their own (decision 10).
- **Existing employees** were set **silently** (a migration, no activity-log entries; decision 15):
  Bank when an account number or an IBAN was on file, Cash otherwise — so no Bank employee is left
  without bank details. Lines of runs approved before today count as Bank, so their bank sheet is as
  it was (decision 3).
- **Payroll (§6):** each line keeps the method of its last calculation, like the other snapshot
  fields — approval recalculates, so an approved month's split never changes; a switch after it
  shows from the next month; a leaver keeps theirs on their last line. No "changed since the last
  calculation" notice for a switch (GUESS, decision 5).
- **Bank sheet:** the **Bank** lines only; its total is the **bank total** (= the run's net only when
  nobody is paid in cash). The bank details are still read at export (GUESS, decision 4).
- **Cash list (new):** an approved run's **Cash** lines — code, name, department, net, empty
  Signature and Received on, Total — to print (A4, phones too) or export (Excel), Arabic or English.
  0.00 lines are listed (decision 6). Same access as the bank sheet; beside it on the run page.
- **Empty exports:** a month with no Bank (or no Cash) line has that button disabled and the page
  says why — never an empty file (decision 7). A month with nobody in it says so once, and an
  approved run with no lines now gets "nothing to export" from the bank sheet instead of a sheet
  holding only its 0.00 Total (GUESS). A draft says, in text, that both wait for approval. Someone
  with the export permission but not every salary sees neither button (GUESS).
- **Tiles:** a tile with several facts lists them one per bullet, never joined with "·" (owner,
  review): the run's Employees and Deductions tiles, Accounting's Taxes tile and the contracts'
  Decided and Notices tiles changed with the Net tile.
- **Run page:** a "Bank" / "Cash" marker on each line, a **Paid by** filter (the API filters) and the
  **Net to pay** tile as bullets — additions, bank, cash — only for someone who sees every line's pay
  (decision 8: the principal sees the net, not its split). The payslip says **Paid by** (decision 14).
  The dashboard, the approval announcement and accounting don't carry the split (decision 13).
- **Demo seed:** the two security guards are paid in cash; everyone else has (fake) bank details.
