# §12 Recruitment

HR posts jobs; people outside the school apply on the school's careers website; HR works through the
applications and hires. **Planned** — spec `docs/specs/2026-12-03-recruitment.md` (draft), plan
`docs/plans/2026-12-03-recruitment-plan.md`. Nothing here is built yet; the GUESS items are what
will be built unless the owner or the school's HR changes them.

## Where it happens

- **DECIDED** (owner, 2026-12-03) — Job posts and applications are handled **in the ERP** by HR. The
  public applies on a **careers portal that is not part of the ERP**: it is the first part of the
  **school's public website**, a separate app. Everything the website shows about the school — its
  name, logo, texts and photos — comes from the ERP's settings, never from code.
- **DECIDED** (owner, 2026-12-03) — The website's server talks to the ERP **inside the server**, with
  a secret key only it holds. The ERP gets **no public pages or endpoints** for this; an applicant's
  browser only ever talks to the website.
- **DECIDED** (owner, 2026-12-03) — The careers pages will live at **`<school-domain>/careers`**.
  Until the rest of the website is live they run at **`careers.<school-domain>`** (one DNS record from
  the school's IT), which then forwards to `/careers`.

## Job posts

- **GUESS** (enforced, plan T2, 2026-12-03) — A job post has: a title (English and Arabic, both required), a department, optionally a
  stage (where the job is) and a job title, the employment type (full-time or part-time 4, 3 or 2
  days), the number of openings (shown on the website), an optional deadline, a description and
  requirements in English and/or Arabic, and up to 10 questions for applicants (short answer, long
  answer or yes/no; required or optional).
- **DECIDED** (lead, 2026-12-03; enforced, plan T2) — A stage, department or job title hidden later stays on the jobs
  that have it; new jobs can't pick a hidden one. One in use by a job can't be deleted, only hidden
  (the rule for every list, §3).
- **DECIDED** (owner, 2026-12-05) — A job post can have **other stages** besides its main stage
  ("Also teaches in"), exactly like an employee's (§3): optional, never the main stage, each once, a
  newly picked stage must be shown (a hidden one the job already has stays). Changing the main stage
  to one of them removes it from the other stages. A copy gets the other stages still shown (one
  hidden since is left out, as for the main stage). A stage head sees the job and its applications
  when its main stage **or any of its other stages** is theirs (Who can do what), and filtering the
  jobs list by a stage finds the jobs that have it as main or other stage. A job with no main stage
  but other stages is at those stages; "Whole school" is a job with none. The "no stage" entry gives
  nobody stage reach and isn't shown on the website. The job's History records the other stages by
  name, like the main stage.
- **GUESS** — Descriptions are **plain text**: paragraphs, and lines starting with "- " shown as
  bullets. No bold or links for now. A description in only one language is shown in that language on
  both language versions of the website.
- **GUESS** (enforced, plan T2, 2026-12-03) — A job is **Draft** (not on the website) → **Open** (on the website) → **Closed** (off
  the list; HR keeps working its applications) → **Archived**. A closed job can be reopened (with a
  deadline that hasn't passed, or none). A draft can be deleted.
- **DECIDED** (lead, 2026-12-03; enforced, plan T2) — A closed job can be archived only when **every application is
  decided** and **every hired applicant has their employee record** (otherwise the screen says how
  many and why). An archived job is **read-only**: no edits, moves, notes, ratings or
  reopening — **except Delete now** on a rejected or withdrawn application, for a privacy request
  (lead, 2026-12-03; enforced, plan T5).
- **DECIDED** (lead, 2026-12-03; enforced, plan T2) — **Any job can be copied**, whatever its status: the copy is a new
  draft with everything except the deadline (left empty) and the applications (never copied). A
  stage, department or job title hidden since is left empty on the copy, so HR chooses again
  (lead, 2026-12-03).
- **GUESS** (enforced, plan T2 and T3, 2026-12-03) — The deadline is the **last day** applications are accepted, until the end of that day
  (Cairo time). The next night (00:05) the job closes by itself and HR is told; if that night is
  missed, the next run still closes it, as closed at the end of its deadline day. **DECIDED** (lead,
  2026-12-03): HR closing it by hand after the deadline has passed (before the night's run) counts as
  closed at the deadline too, and the other managers are told the same way. Without a deadline the job
  stays open until HR closes it.
- **DECIDED** (lead, 2026-12-03) — After it closes, the job's page on the website stays for **30
  days** (Cairo calendar days, counted from the closing) saying it no longer accepts applications,
  then disappears. Reopening the job ends that. A job closed by its deadline counts as closed at the
  end of its deadline day — also when HR closes it by hand after that day, before the night's
  automatic close (lead, 2026-12-03): HR is then told it closed at its deadline, as usual.
- **GUESS** — When the job's openings are all filled, its page suggests closing it; nothing closes
  by itself.
- **GUESS** (enforced, plan T2, 2026-12-03) — Once a job has its first application, its questions can't be added, removed or changed
  in type (their wording can still be corrected).

## Applying (the website)

- **GUESS** — The careers website lists the open jobs (newest first) in Arabic and English; each job
  has its own page with the application form. It shows the number of openings but **never how many
  people applied**.
- **GUESS** (enforced by the ERP, plan T4, and by the website's form, plan T18, 2026-12-04) — The form asks: full name, phone, email (all required), national ID (optional), a CV
  (**PDF or Word .docx, up to 5 MB**, required), the job's questions, an optional note, and a
  **consent** box linking to the privacy notice. Nothing is sent without the consent. The file
  picker refuses another kind of file or one over 5 MB at once, saying why.
- **DECIDED** (lead, 2026-12-03; enforced, plan T4) — A CV is judged by **what the file is**, not
  its name. A Word file is refused when it could do anything on HR's computer: macros, embedded
  objects or controls, or anything it would fetch from outside (a remote template, an external
  picture or frame) — links in the text, such as LinkedIn or an email address, are fine. A file that
  is damaged, oversized inside, or built to confuse a reader is refused too. A Word CV is always
  downloaded (as `APP-0012.docx`), never opened in the browser.
- **GUESS** (enforced, plan T18, 2026-12-04) — After sending, the applicant sees only a **confirmation on screen**: "we received your
  application; if you're shortlisted we'll contact you by phone or email". No account, no tracking
  page, no reference number. **Emails to applicants are Planned** (they need email sending, not set up yet).
- **GUESS** (enforced, plan T18, 2026-12-04) — **Whatever goes wrong, what the applicant typed stays on the page** (only a
  reload loses the chosen file): a wrong field is shown under it; a job that closed meanwhile says
  "this job stopped accepting applications" with a link to the open jobs; a privacy notice that
  changed meanwhile is shown and the consent asked again; too many tries says how many minutes to
  wait (inside the form, not on a page of its own); a form left open over 2 hours asks to press Send
  again; the ERP unreachable says "we couldn't send your application right now". While an
  application is on its way nothing on the form can be changed, and once a job has closed Send stays
  off.
- **GUESS** (enforced, plan T4, 2026-12-03) — **One application per job per email and per phone.** Sending again to the same job with
  the same email or phone changes nothing: HR sees "Applied again" on the first one. (Telling them
  "you already applied" would tell a stranger who has applied; replacing the CV would let anyone
  overwrite someone else's.) Applying to another job is a separate application.
- **DECIDED** (lead, 2026-12-03; enforced, plan T4) — A repeat gets **exactly** the answer a new application would get:
  a closed job says so, a wrong file is refused, and a valid one shows the same confirmation — so a
  stranger learns nothing. Egyptian phone numbers are compared in one form (`0100…` is the same as
  `+20 100…`).
- **GUESS** — The website uses no cookies, no analytics and nothing from other companies.
- **DECIDED** (lead, 2026-12-03; enforced, plan T18, 2026-12-04) — Protection against spam: at most **60 applications an hour from
  one internet address** (one school Wi-Fi on an open day) and **3 an hour from one address with the
  same email** — both settings — counted over the last hour; a hidden trap field; and a check that
  the form wasn't sent in under 3 seconds or left open more than 2 hours. A self-hosted "prove you're
  human" check can be switched on in Settings if spam ever appears (off by default).
- **DECIDED** (lead, 2026-12-03, G-25; enforced, plan T18) — When the ERP can't take an application (it is down or busy),
  the try **doesn't count** towards those limits: an outage never uses up someone's tries. **DECIDED**
  (lead, 2026-12-04): nor does a send refused because the school changed its privacy notice
  meanwhile — that is the school's change, not the applicant's mistake. A send
  the ERP refuses for the applicant's own reason (a wrong field, a closed job, a file too large)
  still counts.
- **DECIDED** (lead, 2026-12-03, G-26; enforced, plans T9 and T18) — Pressing Submit twice, or the website trying again after a
  slow answer, **stores one application**: each press of Submit carries its own reference, and a
  repeat of it gets the same confirmation and changes nothing — no second application, and for
  someone who had already applied, no second "applied again".

## Working through applications

- **GUESS** (enforced, plan T5, 2026-12-03) — Each application moves through **New → Shortlisted → Interview → Offer → Hired**, or ends
  as **Rejected** or **Withdrawn** (the applicant pulled out — HR records it when told). It can move
  back one step (Shortlisted → New, Interview → Shortlisted, Offer → Interview, Hired → Offer while no
  employee record exists). A rejected or withdrawn application can be reopened to the stage it left,
  until it is deleted.
- **GUESS** (enforced, plan T5, 2026-12-03) — Rejecting needs a reason (not a fit, position filled, didn't attend the interview,
  declined by us after the offer, other) and a note — optional, but **required with "other"**
  (DECIDED, lead 2026-12-03). The applicant never sees it.
- **DECIDED** (lead, 2026-12-03; enforced, plan T5) — Many applications can be rejected at once, **at most 200** (a
  bigger selection is refused: "narrow the selection"). Ones already rejected are simply skipped, so
  pressing twice does it once. If any other was decided or moved by someone else, or **the person's
  own application** is in the selection, none is rejected and the screen says why.
- **GUESS** (enforced, plan T5, 2026-12-03) — Anyone who may see applications can add **notes** (kept, never edited or deleted) and
  give their own **1–5 star rating** (changeable). An application shows the average and each
  person's rating.
- **DECIDED** (owner, 2026-12-05; enforced, plan `docs/plans/2026-12-05-interview-rounds.md`) — An
  application at Interview has **interview rounds**, as many as needed (at most 20). Each round has a
  **type** (the school's own list — see Settings), a **date and time**, an optional **place**,
  optional **interviewers** (up to five staff members), a **result** — Scheduled, Passed, Didn't pass
  or Didn't attend — and an optional **note**. No invitation is sent.
  - Rounds can be added, edited, given a result (or set back to Scheduled) and **cancelled** only
    while the application is at Interview; at other stages they stay on the application, read only.
    A cancelled round is kept, marked cancelled with who and when, and can't be changed.
  - The application shows its rounds in date order, numbered ("Round 2 · Technical"); a cancelled
    round has no number. The applications list shows, for one at Interview, the round to deal with:
    "Round 2 of 3 · Technical, Tue 9 Dec, 10:00 AM" (with the year when it isn't this year) — the
    first still Scheduled, else the last with its result.
  - A round still Scheduled reads **"Scheduled"** only while the application is at Interview and its
    time hasn't come; once its time has passed, or the application has left Interview (a round brought
    over from the old interview, say), it reads **"No result recorded"** — history, not a promise
    (lead, 2026-12-05, review).
  - Whoever manages applications manages rounds; whoever sees applications sees them. Interviewers
    show by name; their employee code only to those who may see employees (lead, 2026-12-05,
    review). An interviewer the manager can't see among the staff is refused with its own message.
  - On an archived job the rounds are read only, and the application says that is why.
  - Moving to Interview is a plain move; rejecting with "didn't attend the interview" is unchanged.
  - Two people changing the same round: the second is told who changed it and to reload; the same
    change twice does it once.
  - The single interview date, time and place applications had before became each one's first
    round (no type: "Interview"; "Date not set" when only a place was recorded).
- **GUESS** (enforced, plan T5, 2026-12-03) — If two people act on the same application at once, the second is told who moved it and
  to reload; pressing the same button twice does it once.
- **GUESS** (enforced, plan T5, 2026-12-03) — An application shows the applicant's other applications (same email or phone) to
  whoever may see those jobs.
- **DECIDED** (lead, 2026-12-03; enforced, plan T5) — **A staff member's own application** (found through the email or
  phone of their employee record) is invisible to them: they can't open it or its CV, act on it, or
  get notifications about it. **GUESS** — a user with no employee record is never matched.

## Hiring

- **GUESS** (enforced, plan T6, 2026-12-03) — Marking an application **Hired** creates nothing by itself. A hired application offers
  **Create employee record**: the usual Add employee form opens **filled in** from the application
  (name, phone, email, national ID) and the job (stage, department, work system, and the job title
  when the job has one — otherwise HR picks it, as it is required); HR completes the rest (§3) and
  saves. The employee record and the link are saved together.
- **DECIDED** (lead, 2026-12-03) — The button is **always** there for a hired application without a
  record. The employee form's own rule applies when saving — the hire date can't be in the future
  (§3) — so someone starting next month gets their record on or after their first day; until then
  the application reads "Hired — employee record not created yet".
- **GUESS** (enforced, plan T6, 2026-12-03) — The application then shows its employee record. The employee's profile shows nothing
  about recruitment for now; a link back (and the CV in the employee's documents) comes with the
  Planned employee documents tab.
- **DECIDED** (lead, 2026-12-03, G-24; enforced, plan T6) — A hired applicant who is **already in
  HR** (a former employee, or someone HR added by hand) can't get a second record — the national ID
  is taken, and the refusal names that employee to whoever may see them. HR then **links the
  application to the existing employee** instead (needs "manage applications" and seeing that
  employee). An employee is linked to one application at most. The application shows the employee,
  marked inactive if they have left.

## Who can do what (§2)

- **GUESS** (the keys and these starting roles in place, plan T1, 2026-12-03) — New permissions, with
  the usual scopes (a job's stage decides who in a stage sees it; a job with no stage needs "everyone"). **DECIDED** (lead, 2026-12-03): "their stage" covers the
  stage head's main stage **and their other stages** ("also teaches in"), as everywhere in §2.
  - **View job posts** — HR manager, HR officer, principal (whole school); stage head (own stages).
  - **Manage job posts** (create, edit, publish, close, reopen, archive, copy, delete a draft) — HR
    manager, HR officer.
  - **View applications** (including opening CVs) — HR manager, HR officer, principal; stage head
    (own stages).
  - **Review applications** (notes and ratings) — the same people.
  - **Manage applications** (move, reject, withdraw, reopen, hire) — HR manager, HR officer.
  - **Change recruitment settings** — HR manager.
- **GUESS** — Creating the employee from an application also needs **Add employees** (§2), as any new
  employee does.
- **DECIDED** (lead, 2026-12-03) — Someone without these permissions has no Recruitment in their menu,
  and its pages show "We couldn't find that page", as for every other screen they can't open.

## Privacy

- **GUESS** (enforced, plan T7, 2026-12-03) — The school writes its own **privacy notice** for applicants in Settings → Recruitment
  (English and Arabic); a generic text is filled in at setup and should be checked by the school and a
  lawyer (Egypt's Personal Data Protection Law, No. 151 of 2020). Each application records which
  version of the notice its applicant agreed to. **DECIDED** (lead, 2026-12-03): changing how many
  months applications are kept changes the notice's text, so it makes a new version too, and someone
  filling the form at that moment is asked to tick the consent again.
- **GUESS** (enforced, plan T7, 2026-12-03) — **Rejected and withdrawn applications are deleted 6 months after the decision** (a
  setting, 1–36 months), with their CV, answers, notes and ratings. **DECIDED** (lead, 2026-12-03):
  the months count from the **latest** rejection or withdrawal — reopening an application stops the
  count, and the next decision starts it again; the applicant sending again doesn't restart it. What
  stays is a bare line — the reference (APP-0042), the job, how far it got, the outcome and the dates
  — so the job's figures stay right. Applications still in progress and hired ones are never deleted
  by this rule. Deletion runs every night at 03:15 (an application due on 29 Feb is deleted by the
  03:15 run that morning) and each one is recorded in the activity log, by reference. A night that
  is missed is caught up the next night; a CV file that can't be deleted is tried again every night
  until it goes (the application itself is already cleared), and the failure is reported. CV files
  that belong to no application (left by a submission that failed halfway) are removed after a day.
- **DECIDED** (lead, 2026-12-03; enforced, plan T5) — An HR manager can delete a rejected or withdrawn application
  earlier with **Delete now**, picking the reason: **the applicant's request**, **entered by
  mistake**, or **other** (with a note). The reason shows on the deleted line. It works on an
  archived job too (a privacy request is honoured on any job; lead, 2026-12-03).
- **GUESS** (enforced, plan T4, 2026-12-03) — **CVs open only for those who may view applications** of that job, and **each opening is
  recorded** (like contract documents). Word files are only downloaded, never opened in the browser.
  No CV is ever reachable from the website or the internet.
- **OPEN** — Backups keep deleted applications until those backups expire; the lawyer to confirm the
  notice's wording covers that.
- **OPEN** — Virus scanning of uploaded CVs.

## Notifications (§11)

- **GUESS** — Whoever may manage applications for a job is told of **new applications**, grouped per
  job per day ("5 new applications for Maths teacher"); each item is marked done when the application
  leaves New. **DECIDED** (lead, 2026-12-03): grouping works as in §11 — once the person has read the
  group, the next application starts a new notification. Whoever manages jobs is told when a job
  **closes at its deadline**, with how many applications are **still in progress** (new to offer;
  with none, just the job) — enforced, plan T3: it goes away when the job is reopened or archived.
  Both can be turned off. Notifications name the job, **never the applicant**.

## Activity log (§9)

- **GUESS** — Recorded: every job post change and status change; every application received (by "the
  careers website") or received again; every stage move, rejection, withdrawal, reopening, note added
  (not its text), rating; the employee created from it; each CV opened; each deletion with its
  reason; recruitment settings; each interview round added, edited, given a result or cancelled
  (its type, time and result in words; its place and note only as "set" / "changed"); each round type
  added, renamed, hidden or moved. Application entries name the **reference, never the applicant**, so
  the log keeps no personal data after the application is deleted. Reading job lists by the website
  isn't recorded. Entries made by the careers website keep no internet address or device.

## Settings (§7)

- **GUESS** (the API since plan T7, the screen since plan T13, 2026-12-03) — Settings → Recruitment: the privacy notice (English, Arabic), a short careers
  introduction shown on the website (English, Arabic), how many months to keep rejected and withdrawn
  applications (6), how many applications one internet address may send an hour (60) and one address
  with the same email (3), and the "prove you're human" check (off).
- **DECIDED** (owner, 2026-12-05) — Settings → Recruitment also holds the **interview round types**,
  first HR, Technical, Demo lesson and Principal. The school adds, renames (both languages), hides
  and reorders them (Move up / Move down); none is deleted. A hidden type can't be picked for a new
  round, and stays on the rounds that have it. Changed by whoever may change recruitment settings;
  read by every recruitment role.
