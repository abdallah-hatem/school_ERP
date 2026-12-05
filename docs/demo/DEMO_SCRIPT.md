# Demo script — HR module

The story we show a school, in order. Each step lists what to do and what must be true. The dry run
(`docs/CONVENTIONS.md` → Demo dry run) walks exactly this script; keep it in step with the product.

Demo data: the seed (`pnpm --filter api db:seed`) — about 40 employees (one teaches in two stages:
Mostafa Reda Salem, Primary, also Preparatory), the school's penalty catalogue, a month of penalties
in every status (Pending stage review, Waiting for HR, Approved, Rejected, Cancelled) and lateness,
a DRAFT payroll run for that month, the six months before it approved, and two stage heads who sign
in with the admin's password: `primary.head@school.local` and `prep.head@school.local`.
**The demo month is the month the seed runs in** (from the 4th; on the 1st–3rd it is last month),
so this script says "the demo month" and "last month", never a month's name. Its penalties sit on
days before the seeding day, so today stays free for the penalties recorded in the demo — except
when seeded on the 4th itself: then Mostafa's two pending penalties and EMP-0014's third Unexcused
absence are dated today (a "once per day" violation for them today is refused). Seed the demo
database for the demo day (`SEED_TODAY`, `docs/demo/DRY_RUN.md` → Seeding for a date).
**Don't present on the 1st–3rd** with a database seeded then: the demo month is last month, so the
dashboard opens on an empty current month ("No run yet"). Seed with `SEED_TODAY` on the 4th or
later, or present after the 3rd. (On 1–3 June it is worse: May is last contract year, so a penalty
recorded today starts again at level 1 — §4 counts repeats per contract year.)
Recruitment (step 10): one open job, **Mathematics Teacher — Preparatory** (two questions), with six
made-up applications — two New, one Shortlisted (4 stars and a note), one at Interview (a passed
HR round three days ago and a Technical round in two days, Room 12), one at Offer (passed HR and
demo-lesson rounds) and one Rejected. A seed run on an older demo database adds them once.
After `prisma migrate deploy` on an older demo database, **run the seed once more** (same
`SEED_ADMIN_PASSWORD`): it switches off "once per day" for the violations that repeat in a day,
marks the managing job titles and stores the principal's photo. It also adds the two same-day
"Late to class" penalties the old rule refused and recalculates the draft run; nothing else in the
month changes. That works only in the period the database was seeded for: a database seeded for an
earlier month (its draft run is not this demo month's) is **refused, nothing changed** — seed a
fresh database instead.

Before the demo, on the demo database:
- **Two more logins** (Administration → Users → Add user): an **HR officer** and an **Accountant**,
  each with their employee record picked under "Who is this person in HR?". The seed makes only
  the admin. Sign each in once to choose their password.
- **Two or three employees insured** (employee → Edit → Social insurance: Insured, number, date,
  insured salary) **before the month is approved**, so the Payroll taxes statement has an Insured
  table and an insurance share.
- **Older demo database** (seeded before 2026-11-30, in the same month): after `prisma migrate deploy`, run the seed once
  more — it gives the demo staff their bank details and pays the two security guards in cash
  (the migration alone makes everyone without an account Cash).
- **The careers website** (`apps/website`) running beside the ERP on the same data, open in a
  second browser window (in Arabic). Have a small PDF CV ready on the laptop and a phone.

## 1. Sign in
- Open the app in Arabic (`/ar` — the default language is English). The sign-in page shows the school's logo and name before signing in.
- ✔ The sign-in page is split in two: a light teal panel with the school's name, a headline and the office
  scene (the monitor's bars grow in, the mug steams, two cards bob), and the form beside it. In Arabic
  the panel moves to the right and the cards' text reads right to left; the drawing itself doesn't flip.
  On a phone the panel sits on top (name, EN/ع switch, the scene cropped) with the form under it.
- Wrong password → a clear Arabic message; correct password → the dashboard.

## 2. Dashboard
- Active headcount with the split by stage; this month's payroll (status + net); pending and
  approved penalties this month; quick links. ✔ On the teal "Active employees" tile the sunflower
  circle sits in the corner, clear of the label.
- **Charts** (signed in as the System admin — no other starting role sees them): between the tiles
  and the quick links, Payroll cost, Headcount, Penalties and lateness, Deductions vs net. The seed
  approves the six months before the demo month, so there are trends. ✔ The **6 months / 12 months**
  switch at the top right reloads them in place (a laptop opens on 12, a phone on 6). ✔ Payroll
  cost: last month in full teal with its net printed, earlier months pale, the demo month a gap
  (still a draft). ✔ Hovering a month — or
  tabbing to a chart and using the arrow keys — shows its figures. ✔ **Table** on any card shows the
  same numbers as a table, **Chart** brings the chart back. ✔ Deductions vs net: net + insurance +
  income tax + penalties = the gross in the card's line, checked by hand against Accounting →
  Approved payroll for last month. ✔ In Arabic the months run right to left (newest on the left), the
  axis labels sit on the right, digits stay Latin. ✔ Signed in as the HR manager alone: the
  dashboard has no charts and no switch.
- The menu is grouped by module, in this order: Dashboard; School (المدرسة — Students, Academics,
  Attendance, Exams & grades, all marked "Soon"); HR (Employees, Contracts, Penalties, Lateness,
  Payroll, Recruitment — "التوظيف" in Arabic, opening the jobs list — then Leave & permissions marked
  "Soon"); Accounting (Approved pay — "الرواتب المعتمدة" in Arabic; its
  page is titled Approved payroll — Payroll taxes, then Fees marked "Soon"); Transport and Parent
  portal marked "Soon"; Administration (Settings, Activity, Users, Roles). The "Soon" rows are dimmed
  and do nothing when tapped — they show where the coming modules will live. The bell sits in the
  top bar; its **Notification settings** link opens My account → Notifications, where a switch
  saves at once (dimmed while saving, "Different from default" once changed). Settings →
  Notifications holds the school's defaults and saves with **Save**.
- Typing in a list's search (Employees, Penalties, Users, Activity, a run's lines): ✔ a small spinner
  takes the magnifier's place while the list reloads.
- Switch **ع ↔ EN**: the whole layout mirrors without a reload and stays on the same page.
- ✔ The browser tab reads "Dashboard · <school name>" (لوحة التحكم · <اسم المدرسة> in Arabic), like
  the sign-in page; the school name in the desktop sidebar is shown whole (up to two lines).

## 3. Penalties — the rules come from the school's own regulations

**Two steps (owner, 2026-11-21).** Every penalty goes to the head of the stage where it happened,
then to HR.
- Open Employees → **Mostafa Reda Salem**. ✔ His page shows **Also teaches in: Preparatory**; his
  card has "+ Preparatory" beside Primary. Filter the employees by Preparatory: ✔ he is there too.
- Penalties → **Record a penalty** for him. ✔ A **Stage where it happened** picker appears with
  Primary and Preparatory only. Pick Preparatory: ✔ the preview says "It goes to the stage head of
  Preparatory first, then to HR." Save. ✔ It is listed as **Pending stage review**, with
  "Preparatory" under the violation.
- Sign in (second window) as **prep.head@school.local**. ✔ The bell: "Penalty waiting for your
  review". Open it: the penalty's **Steps** say "Waiting for the stage head of Preparatory".
  **Approve** → add a note → **Approve and send to HR**. ✔ Waiting for HR, "Approved at the stage
  review by Hoda …" with the time (12-hour). Back as the admin: ✔ "Penalty waiting for your
  approval".
- As **primary.head@school.local**: ✔ the Preparatory penalty is nowhere in their list, search or
  counts (it isn't their stage), though he is a primary teacher.
- As prep.head, open the seed's Preparatory penalty waiting for review (Mostafa's, in the demo
  month) and **Reject** it: ✔
  Reject stays disabled until a reason is typed; the row then reads **Rejected** with "Reason: …".
  ✔ Whoever recorded it gets "Penalty you recorded was rejected".
- Back as the admin (HR step): filter **Waiting (stage or HR)**; approve one. ✔ Only now are the
  level and the deduction fixed. Reject another with a reason: ✔ Rejected, "Rejected by HR".
- Record a penalty in **Kindergarten** (no stage head): ✔ the preview says it goes straight to HR,
  and it is listed as **Waiting for HR**.
- ✔ The dashboard: **Penalties waiting** counts both steps; **Approved penalties** only HR-approved.

- Open **Record a penalty**. Pick an employee who already has approved penalties for a violation
  (search by name or code), pick that violation (grouped under the school's tables, in the school's
  own wording), keep today's date.
- The **live preview** shows the repeat level and the deduction from the catalogue
  (e.g. "4th time — 2 days"). ✔ It matches the regulation table.
- Record it **signed in as the HR officer** (second window) and Save (it waits for the stage head;
  for a stage without one, straight for HR). Back as the admin (after the stage review, if any):
  ✔ the bell shows "Penalty waiting for your approval" with the employee, violation and level;
  clicking it opens that penalty with **Approve** → approve. ✔ The bell item now reads "Approved by
  …". (Whoever records a penalty isn't notified about it — that is why the HR officer records it.)
  (Pick a pair with no pending penalty — not Mostafa's "Late to class", the seed's third one in the
  demo month is pending — or approve that earlier one first: penalties are approved in date order.)
- Approve any other penalties of the month still waiting (either step) from the list's row menu —
  a stage review first where there is one (payroll can't be approved while any are waiting). ✔ Where one employee has two pending for the same violation,
  the later one's **Approve** is greyed out with "Approve or cancel the … penalty for this
  violation first."; approve the earlier one, then the later one gets the next level.
- **A backdated penalty** (before the month is approved): record one for an employee who already has
  approved penalties for that violation, dated **before** them (e.g. EMP-0014, Unexcused absence,
  on a day between his first and second absence in the demo month — the seed always leaves one
  free). ✔ The
  form lists the approved penalties it would move up ("<his second absence's date>: level 2 → 3,
  Deduct 0.5 day → Deduct 1 day") and says recording changes nothing. Approve it → ✔ the confirmation
  lists them again and its button reads **Approve and update 2 penalties**; after it, the list shows
  the new levels and the employee's **History** has a "Raised the level of the penalty …" entry for
  each (rows: Penalty date, Occurrence, Days, "Raised by approving the penalty dated" <the day you
  chose>).
  The draft run then says "Penalties changed since the last calculation" with **Recalculate now**
  (while a penalty of the month is still pending, the pending notice shows first). A date whose
  later penalties sit in an **approved** payroll month is refused under the date, naming the month —
  ✔ only the refusal (no "Can't be in the future" under it) and Save stays disabled until the
  employee, violation or date changes.
- Open **Record a penalty** again with the same employee, violation and date. ✔ The preview says
  this violation counts once per day and the employee already has one on this date; Save moves the
  message under the date — ✔ it shows once, not twice. (Late to class is different: it can be recorded several times a day.)
- Settings → Penalty catalogue: type part of a violation's name in the search (Arabic, then
  English). ✔ Only matching violations show, their groups open, the match is marked; a word nothing
  has → "No violations match" with **Clear filters**. Violations that can repeat in a day carry a
  "Can repeat in a day" badge; their Edit dialog has the **Once per day** switch off.
- Same screen, the **Penalty actions** card above the groups: ✔ today's ten (Notice … Dismissal) with
  their effect and how many levels use each. **Add action** → names, pick **Deduct a % of salary**
  (✔ it asks which salary: the salary for the month or the basic salary). Edit a violation and pick it
  for a level: ✔ the number field becomes a percent with "of the salary for the month"; save 10 and
  the level reads "Deduct 10% of the salary for the month". Check by hand later on the payslip: 10% of
  the line's salary for the month, to the piastre.

## 4. Lateness
- Open the month. Type minutes for one employee (e.g. 90) — the days update while typing from the
  rule shown on the page (90 min → 0.75 day by default). Save.

## 5. Payroll — draft
- Open the month's run. No "pending penalties" warning should remain once they're approved
  (if the run was calculated before, it asks you to **Recalculate**).
- **Recalculate.** ✔ Check one line by hand: lateness amount = days × month salary ÷ day divisor
  (e.g. 0.75 × 20,000 ÷ 30 = 500.00).
- **Rows per page** under the lines → 500: ✔ every employee on one page; scrolling the lines keeps
  the column names on top, inside the card. Every payroll table (HR runs, a run, an employee's
  Payroll tab, Accounting → Approved payroll and its month, Payroll taxes) has the same picker (10–500).

## 6. Settings change the numbers (the key moment)
- Settings → HR rules: change a rule, e.g. grace minutes 0 → 30. The example line updates live
  (90 min → 0.25 day). Save. ✔ The last card, **Employees**, holds the default probation length
  (3 months); an employee's profile shows **Probation ends** under the hire date.
- Back on the draft run: ✔ a note says the HR rules changed since the last calculation, with
  **Recalculate now** (it goes once recalculated).
- **View change history** (top of Settings) → Activity, filtered to Settings: ✔ the grace-minutes
  change is at the top, with who made it and old → new (Administration → Activity shows it too).
  Activity also holds sign-ins (and failed ones), employee edits, the lists, lateness, payroll and
  penalties; an employee's **History** tab lists their edits ("Department: Science → Maths") and
  their penalties. ✔ Open the History of the employee from step 3: the penalty you recorded and
  approved is there twice — "Recorded a penalty for …" (the violation by name, the level, Pending)
  and "Approved the penalty for …" (Pending → Approved). ✔ On Activity, search the employee's code
  (e.g. EMP-0007): their entries and their penalties' show.
- Back to the run → **Recalculate** → ✔ the same employee's lateness drops (0.25 × 20,000 ÷ 30 =
  166.67) and the totals follow.
- The run's **History** tab (beside **Employees**): ✔ "Created the payroll run for …" (not on a
  run the seed made before the audit log existed), each **Recalculate** with only the totals that
  changed, before → after (net, penalties …), and any adjustment with the employee, "Addition",
  the amount in EGP and the reason — no codes or raw figures. ✔ The net after → equals the run's Net
  to pay tile. Switching tabs keeps the header (no flash). ✔ Click **Recalculate** and go straight to
  **History** (no reload): the new entry is already at the top. An empty History says the run's
  creating, recalculating, adjusting and approving will be listed there (not "this employee").
- Put the rule back afterwards if the demo continues on the same data.

## 7. Approve
- **Approve payroll** → confirmation explains it recalculates once more and locks the month.
- After approval: read-only, **Export bank sheet** downloads an Excel file, each row has a payslip.
  ✔ The run's **History** tab now starts with "Approved the payroll run for …" (Draft → Approved).
  ✔ The sheet lists the employees **paid by bank** only — everyone but the two security guards —
  with the bank, account number and IBAN of each, and a **Total** row equal to the **Bank** figure in
  the Net to pay tile (not the whole net).
- **Cash list** (beside Export bank sheet): ✔ the two security guards, each with their net, an empty
  Signature and Received on, and a **Total** equal to the tile's **Cash** figure. Bank + Cash = Net to
  pay, checked by hand. **Print** opens A4 (try it on the phone too); **Export Excel** downloads the
  same rows. ✔ In Arabic the list reads right to left.
- ✔ The **Net to pay** tile lists additions, Bank and Cash as bullets; each line shows "Bank" or
  "Cash" by the department, and **Paid by → Cash** leaves the two guards. Signed in as the
  principal: no Bank / Cash anywhere, the net still shows.

## 8. Payslip
- Open the payslip of the employee from step 3. ✔ Each penalty is listed with its level, days and
  amount, and they add up to the line's penalty total; lateness, adjustments and net match the line.
  ✔ Lateness shows the grace taken off, e.g. "130 minutes − 30 minutes grace = 100 minutes = 0.75
  day" (a run calculated before this change shows it after a Recalculate).
  ✔ The employee fields say **Paid by: Bank** (a security guard's payslip: Cash).
- Employee → Edit → **Salary payment**: ✔ the method is required; choosing **Bank** with no account
  number or IBAN is refused under the account number; choosing **Cash** keeps the bank details.
- Print → one A4 page, in Arabic and in English.
- Settings → **Accounting** (signed in as System admin or Accountant): the payroll tax rule —
  monthly slices, martyrs' fund, insurance share. ✔ The example receipt shows Net pay 10,000.00,
  + Income tax 1,017.00, + Martyrs' fund 5.51, then "Gross the school pays" EGP 11,022.51. Typing
  in the Net pay box groups as you type (`15000` → `15,000`) and completes to `15,000.00` on leaving
  it; the receipt then reads 2,267.78 · 8.64 · EGP 17,276.42. By hand: taxable 11,022.51; tax = 125 + 187.50 +
  (11,022.51 − 7,500) × 20% = 1,017.00; fund = 11,022.51 × 0.05% = 5.51; 11,022.51 − 1,017.00 −
  5.51 = 10,000.00 (the net is what the employee is paid).
- Sign in as the **Accountant** → ✔ Settings is in the menu and opens straight on Accounting, the
  only section listed; the rule can be changed. An HR officer opening `?section=accounting` → ✔
  lands on their first section, no error.
- Still as the Accountant, **Payroll taxes**: the year's twelve months. ✔ The month approved in
  step 7 shows *Approved* with its gross (so do the six months before it, approved by the seed —
  those of the same year); a month HR
  hasn't approved shows *Draft in HR* (dashed);
  the rest say there is no payroll or that they haven't started. Open the approved month → the
  statement: ✔ net + insurance share + income tax + martyrs' fund = gross across the top, checked
  by hand; the Insured and Not insured tables each end with a subtotal, and the two subtotals add up
  to the gross. ✔ An insured line's insurance share = insured salary × 11% (6,500.00 → 715.00). ✔ The tax rule at the foot matches Settings → Accounting and says "Same as today's
  rule". **Excel** downloads the lines and a sheet with the rule; **Download PDF** prints the
  statement (landscape A4, no menu). An HR officer opening the Payroll taxes link → ✔ not found.
- Still as the Accountant, Accounting → **Approved payroll**: ✔ only the months HR approved, newest first,
  with net, insurance, taxes and gross. Open the month from step 7 → ✔ HR's figures, read only,
  one card per employee on every screen: salary, penalties, lateness, adjustments and net match
  HR's run, then insurance share, income tax, martyrs' fund, and the gross on the card's band.
  ✔ On a laptop the cards scroll inside their box with the search above and the pagination below
  in sight; on a phone they scroll with the page. While it loads, the header already shows the pill
  and the four buttons. ✔ On two cards, net + insurance + tax + fund = gross by hand. The month's totals are the four
  tiles at the top (Net paid, Insurance share, Taxes, Gross); the Gross tile equals the Payroll
  taxes statement's gross. The printout / PDF ends with the "Month total · all 38" row. A draft month → ✔ not listed.
  ✔ The month says **Pending transfer**. **Return to HR** → the dialog won't confirm without a
  reason; give one → ✔ back on the list, the month gone. As HR: ✔ the bell says Accounting returned
  it (in Arabic too, a Latin reason reads whole), the runs list shows *Draft* + *Returned*, the run
  says "Returned by Accounting …" with the reason; Activity (as HR or the admin — the Accountant has
  no Activity) → ✔ the return on the month and on HR's run, "Pending transfer → Returned to HR" in
  words; fix something the reason names (e.g. lateness), **Recalculate**, approve it again → ✔ it is
  back in Accounting → Approved payroll, pending, the notice gone, and its net, taxes and gross are
  the new ones. As the Accountant, **Finalize** → ✔ *Finalized ·
  transferred*, Return and Finalize are gone; HR's run and runs list show *Finalized · transferred*.
- Click the employee's name (on the payslip, or in the run's "Employees this month") → ✔ their
  profile opens. Every employee name in the app does this (penalties, lateness, the run).
- Under the profile's name: ✔ **Signs in as: <user>** for the accountant's employee record (a link to
  the user), **No sign-in account** for most employees. Administration → Users: ✔ the list's
  **Employee record** column; a user's page asks **Who is this person in HR?** (pick their employee
  record — only roles limited to a stage, a team or themselves need it).
- On the profile, **Details** shows the social insurance, bank account, emergency contact and
  qualification cards. **Edit** → choose *Insured*: the insurance number, registration date and
  insured salary appear and are required; choose *Not insured*: they disappear and are cleared.
  ✔ The insured salary groups as you type (9,000.00). A wrong IBAN is refused with a clear message.
- The seeded principal (employee 1) shows his photo on his card and profile; every other employee
  shows a male or female silhouette. On **Edit** choose a photo (PNG, JPG or WebP, up to 2 MB),
  then **Upload photo**; **Remove photo** takes it off. Another file type is refused.

## 9. Phone
- Same app at phone width: top bar with the school name and the menu, drawer navigation, cards
  instead of tables, the payroll tiles readable without long scrolling; the bell opens as a
  full-screen sheet.

## 10. Recruitment — from a job post to a new employee

HR posts a job in the ERP; a candidate applies on the school's careers website (a separate site);
HR works the application and hires. Two windows: the ERP (as the admin) and the careers website.

- **Post a job.** HR → Recruitment: ✔ the seeded *Mathematics Teacher — Preparatory* is listed Open
  with its 6 applications; open it → ✔ the stage tabs count New 2, Shortlisted 1, Interview 1,
  Offer 1, Rejected 1. The **Interview** tab: ✔ *عمر سعيد خليل* reads "Round 2 of 2 · Technical, <day>,
  11:30 AM" under the stage. Back → **New job**: both titles, department *Science*, stage *Primary*, job
  title *Teacher*, *Full-time*, a short description with "- " lines, **Show preview** (✔ the lines are
  bullets), **Add question** "Can you start in January?" (answer type *Yes / no*, Required) →
  **Publish**. ✔ Listed *Open*.
- **Apply on the website** — `/ar/careers`. ✔ Both jobs, newest first, with department, stage and
  type; no count of applicants anywhere. Open the new job → **Apply for this job**: name (in Arabic),
  mobile, email, national ID, the CV (PDF), *Yes* to the question, tick the consent (its
  **privacy notice** link opens the notice in a new tab) → **Send application**. ✔ The confirmation
  "we received your application for …; if you're shortlisted we'll contact you by phone or email" —
  no account, no reference number. Switch to **English** at the top: ✔ the same pages in English.
- **The notification.** Back in the ERP: ✔ the bell has "New application for <job>" (the job, never
  the applicant). Click it → ✔ the job's applications on the **New** tab, with the applicant.
- **Work the application.** Open it: ✔ details, the answer, the CV (**Open CV** — each opening is
  recorded), the privacy-notice version agreed to. Give **4 stars**, **Add a note** → ✔ both show at
  once, with your name. **Shortlist** → **Move to interview** (no questions asked) → ✔ the
  **Interview rounds** card. **Add round**: type *HR*, tomorrow, 10:00 AM, place "Room 12", yourself
  as interviewer → ✔ "Round 1 · HR", Scheduled. Its ⋯ → **Record result** → *Passed*. **Add round**
  *Technical* the day after → its ⋯ → **Cancel round** → ✔ kept, crossed out, "Cancelled by …".
  **Make offer** → ✔ the rounds stay, read only → **Mark hired** → ✔ "Hired — employee record not
  created yet". Its **History** tab: ✔ every step in words (New → Shortlisted …, "HR · Result:
  Scheduled → Passed", "HR · Place: Set" — never the applicant's name, the place or the note).
- **Round types.** Settings → Recruitment → **Interview round types**: ✔ HR, Technical, Demo lesson,
  Principal. **Move up** *Principal* → ✔ it swaps with *Demo lesson*; **Hide** it → ✔ the round
  form no longer offers it; **Show** it again.
- **Create the employee.** **Create employee record** → ✔ the Add employee form opens filled in:
  the name (in its language's field), national ID, phone, email, stage *Primary*, department
  *Science*, job title *Teacher*, *Full-time*. Fill the rest (other-language name, gender, birth
  date, hire date — not in the future — salary, bank account) → **Save**. ✔ Back on the application:
  "EMP-… · name · Active", linked to the new employee's profile; **Back to offer** is greyed. The
  job shows "The opening is filled" with **Close job**.
- **Privacy.** On the website, the footer's **Privacy notice** (`/ar/privacy`): ✔ the school's notice
  from Settings → Recruitment, with its version; the 6-month deletion of unsuccessful applications
  is in it.
- **Phone:** ✔ the careers list, job page, form and confirmation, and the ERP's application page,
  all without sideways scrolling.
