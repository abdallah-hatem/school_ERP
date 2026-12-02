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

- **GUESS** — A job post has: a title (English and Arabic, both required), a department, optionally a
  stage (where the job is) and a job title, the employment type (full-time or part-time 4, 3 or 2
  days), the number of openings (shown on the website), an optional deadline, a description and
  requirements in English and/or Arabic, and up to 10 questions for applicants (short answer, long
  answer or yes/no; required or optional).
- **GUESS** — Descriptions are **plain text**: paragraphs, and lines starting with "- " shown as
  bullets. No bold or links for now. A description in only one language is shown in that language on
  both language versions of the website.
- **GUESS** — A job is **Draft** (not on the website) → **Open** (on the website) → **Closed** (off
  the list; HR keeps working its applications) → **Archived** (read-only). A closed job can be
  reopened (with a deadline that hasn't passed, or none). Only a closed job whose applications are all
  decided can be archived. A draft can be deleted; an archived job can be copied into a new draft.
- **GUESS** — The deadline is the **last day** applications are accepted, until the end of that day
  (Cairo time). The next night the job closes by itself and HR is told. Without a deadline the job
  stays open until HR closes it.
- **GUESS** — When the job's openings are all filled, its page suggests closing it; nothing closes
  by itself.
- **GUESS** — Once a job has its first application, its questions can't be added, removed or changed
  in type (their wording can still be corrected).

## Applying (the website)

- **GUESS** — The careers website lists the open jobs (newest first) in Arabic and English; each job
  has its own page with the application form. It shows the number of openings but **never how many
  people applied**.
- **GUESS** — The form asks: full name, phone, email (all required), national ID (optional), a CV
  (**PDF or Word .docx, up to 5 MB**, required), the job's questions, an optional note, and a
  **consent** box linking to the privacy notice. Nothing is sent without the consent.
- **GUESS** — After sending, the applicant sees only a **confirmation on screen**: "we received your
  application; if you're shortlisted we'll contact you by phone or email". No account, no tracking
  page. **Emails to applicants are Planned** (they need email sending, not set up yet).
- **GUESS** — **One application per job per email and per phone.** Sending again to the same job with
  the same email or phone changes nothing: the applicant sees the same confirmation, and HR sees
  "Applied again" on the first one. (Telling them "you already applied" would tell a stranger who has
  applied; replacing the CV would let anyone overwrite someone else's.) Applying to another job is a
  separate application.
- **GUESS** — The website uses no cookies, no analytics and nothing from other companies.
- **GUESS** — Protection against spam: limits on how often one internet address can send (generous
  enough for many people applying from one school Wi-Fi at an open day), a hidden trap field, and a
  check that the form wasn't sent impossibly fast. A self-hosted "prove you're human" check can be
  switched on in Settings if spam ever appears (off by default).

## Working through applications

- **GUESS** — Each application moves through **New → Shortlisted → Interview → Offer → Hired**, or ends
  as **Rejected** or **Withdrawn** (the applicant pulled out — HR records it when told). It can move
  back one step (Shortlisted → New, Interview → Shortlisted, Offer → Interview, Hired → Offer while no
  employee record exists). A rejected or withdrawn application can be reopened to the stage it left,
  until it is deleted.
- **GUESS** — Rejecting needs a reason (not a fit, position filled, didn't attend the interview,
  declined by us after the offer, other) and an optional note. The applicant never sees it.
- **GUESS** — Many applications can be rejected at once (up to 200), all or none: if any was already
  decided or moved by someone else, none is rejected and the screen names them.
- **GUESS** — Anyone who may see applications can add **notes** (kept, never edited or deleted) and
  give their own **1–5 star rating** (changeable). An application shows the average and each
  person's rating.
- **GUESS** — Interview stage can hold a date, time and place for the record; no invitation is sent.
- **GUESS** — If two people act on the same application at once, the second is told who moved it and
  to reload; pressing the same button twice does it once.
- **GUESS** — An application shows the applicant's other applications (same email or phone) to
  whoever may see those jobs.
- **GUESS** — Nobody acts on their own application (a staff member applying to another job).

## Hiring

- **GUESS** — Marking an application **Hired** creates nothing by itself. A hired application offers
  **Create employee record**: the usual Add employee form opens **filled in** from the application
  (name, phone, email, national ID) and the job (stage, department, job title, work system); HR
  completes the rest (§3) and saves. The employee record and the link are saved together.
- **GUESS** — Because an employee's hire date can't be in the future (§3), the record is created on or
  after the first working day; until then the application reads "Hired — employee record not created
  yet".
- **GUESS** — The application then shows its employee record. The employee's profile shows nothing
  about recruitment for now; a link back (and the CV in the employee's documents) comes with the
  Planned employee documents tab.

## Who can do what (§2)

- **GUESS** — New permissions, with the usual scopes (a job's stage decides who in a stage sees it; a
  job with no stage needs "everyone"):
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

## Privacy

- **GUESS** — The school writes its own **privacy notice** for applicants in Settings → Recruitment
  (English and Arabic); a generic text is filled in at setup and should be checked by the school and a
  lawyer (Egypt's Personal Data Protection Law, No. 151 of 2020). Each application records which
  version of the notice its applicant agreed to.
- **GUESS** — **Rejected and withdrawn applications are deleted 6 months after the decision** (a
  setting, 1–36 months), with their CV, answers, notes and ratings. What stays is a bare line — the
  reference (APP-0042), the job, how far it got, the outcome and the dates — so the job's figures stay
  right. Applications still in progress and hired ones are never deleted by this rule. Deletion runs
  every night and each one is recorded in the activity log, by reference.
- **GUESS** — An HR manager can delete an application earlier when the applicant asks (once it is
  rejected or withdrawn), with a reason.
- **GUESS** — **CVs open only for those who may view applications** of that job, and **each opening is
  recorded** (like contract documents). Word files are only downloaded, never opened in the browser.
  No CV is ever reachable from the website or the internet.
- **OPEN** — Backups keep deleted applications until those backups expire; the lawyer to confirm the
  notice's wording covers that.
- **OPEN** — Virus scanning of uploaded CVs.

## Notifications (§11)

- **GUESS** — Whoever may manage applications for a job is told of **new applications**, grouped per
  job per day ("5 new applications for Maths teacher"); each item is marked done when the application
  leaves New. Whoever manages jobs is told when a job **closes at its deadline**, with how many still
  wait. Both can be turned off. Notifications name the job, **never the applicant**.

## Activity log (§9)

- **GUESS** — Recorded: every job post change and status change; every application received (by "the
  careers website") or received again; every stage move, rejection, withdrawal, reopening, note added
  (not its text), rating; the employee created from it; each CV opened; each deletion; recruitment
  settings. Application entries name the **reference, never the applicant**, so the log keeps no
  personal data after the application is deleted. Reading job lists by the website isn't recorded.

## Settings (§7)

- **GUESS** — Settings → Recruitment: the privacy notice (English, Arabic), a short careers
  introduction shown on the website (English, Arabic), how many months to keep rejected and withdrawn
  applications (6), and the "prove you're human" check (off).
