# Recruitment and the careers website — spec (draft, 2026-12-03)

Module 15 of the client's proposal (its last phase). Owner, 2026-12-03: **HR posts jobs and works
through applications in the ERP; the public applies on a careers portal that is not part of the
ERP** — it is the first part of a new app in this monorepo, `apps/website`, the school's public
website (a generic product: every school's name, logo, text and photos come from the ERP, never from
code). Plan: `docs/plans/2026-12-03-recruitment-plan.md`. Business section: §12
(`docs/business/12-recruitment.md`).

Markers as in `docs/BUSINESS_LOGIC.md`: **DECIDED** (owner), **GUESS** (our recommended default,
for the owner and the school's HR to confirm), **OPEN** (not decided; the build doesn't depend on
it). Every GUESS below is what gets built if nobody changes it.

## What exists today

Nothing for recruitment. HR adds employees by hand (§3). The ERP has no public endpoint but sign-in,
the sign-in page's school name and logo, the app icons and `/health` (§2). Uploaded files are
stored by `FileStorageService` and open only for whoever may see their record (ARCHITECTURE →
Files follow their record). Email sending isn't set up (§11: in-app and push only).

## What it adds

1. **Job posts in the ERP** (Recruitment, under HR in the menu): draft → open → closed → archived,
   in English and Arabic, with optional questions per job.
2. **A public careers website** (`apps/website`): the list of open jobs, each job's page, an
   application form with a CV upload, and a privacy notice — in Arabic and English.
3. **Applications in the ERP**: a pipeline per job (new → shortlisted → interview → offer → hired,
   or rejected / withdrawn), notes, ratings, bulk reject, and a history of who moved what.
4. **Hired → employee**: a hired applicant's details pre-fill a new employee record, which HR
   completes.
5. **Privacy**: a consent line on the form, a notice the school edits, and rejected or withdrawn
   applications (and their CVs) deleted after a set number of months.
6. **An internal service API**: the website's server calls the ERP API over the server's internal
   Docker network with a service key. The ERP gets **no public endpoint**; the applicant's browser
   only ever talks to the website.

## Users and roles

| Who | What they do | How they get in |
|---|---|---|
| **Applicant** (the public) | Reads open jobs, applies with a CV | The website; no account, no sign-in, no cookies |
| **HR manager** | Everything: jobs, applications, hiring, recruitment settings | ERP, signed in |
| **HR officer** | Jobs and applications; hiring (creating the employee needs Add employees, which they hold) | ERP |
| **Principal** | Sees jobs and applications for the whole school, adds notes and ratings | ERP |
| **Stage head** | Sees jobs and applications of their own stages, adds notes and ratings | ERP |
| **System admin** | Everything (holds every key) | ERP |
| **The website** | Reads open jobs and the school profile; submits applications | The service key, internal network only |

### New permissions (module `recruitment`) — GUESS

Keys follow §2's style (`<module>.<area>.<action>`) and its scopes. A job has a stage (optional);
`own_stage` reaches the jobs of the user's stages and those jobs' applications. A job with no stage
(or the "no stage" entry) is reached only with scope `all`.

| Key | Allows | Starting roles (scope) |
|---|---|---|
| `recruitment.jobs.view` | See job posts (all statuses) and their application counts | HR manager, HR officer, principal (all); stage head (own stage) |
| `recruitment.jobs.manage` | Create, edit, publish, close, reopen, archive, copy, delete a draft | HR manager, HR officer (all) |
| `recruitment.applications.view` | See applications, their answers, notes, ratings and history; **open CVs** | HR manager, HR officer, principal (all); stage head (own stage) |
| `recruitment.applications.review` | Add notes; give one's own rating | HR manager, HR officer, principal (all); stage head (own stage) |
| `recruitment.applications.manage` | Move between stages, reject (one or many), mark withdrawn, reopen, mark hired | HR manager, HR officer (all) |
| `recruitment.settings.edit` | Settings → Recruitment (privacy notice, intro text, retention months, CAPTCHA switch) | HR manager (all) |

- Viewing Settings → Recruitment needs `recruitment.jobs.view`; changing it `recruitment.settings.edit`.
- **Creating the employee** from a hired application needs `recruitment.applications.manage` **and**
  `hr.employees.create` (which already means seeing every salary, §2). No new key for it.
- Every write also needs the matching view key covering the job (the contracts pattern).
- A migration grants these to the starting roles by `JOIN "roles"` on the key, so a deleted
  starting role is skipped (ARCHITECTURE → Roles as data).
- **Nobody acts on their own application** — an ERP user who is also an applicant (matched by the
  linked employee's email or phone) can't move, rate or note it (409 `OWN_APPLICATION`). GUESS; rare.

## Entities

All tables belong to the new module `recruitment` (above `hr` in the module order; nothing below
depends on it). Personal fields are marked **(P)**: the retention job clears them.

### Job post — `recruitment_jobs`

| Field | Rule |
|---|---|
| Public id | 8 characters (lower-case letters and digits, random, unique), used in the website's address: `/<lang>/careers/<publicId>-<slug>`; the slug comes from the English title and is cosmetic (a wrong slug redirects to the right one) |
| Title (English, Arabic) | Both required, up to 150 characters each |
| Department | Required; from HR's departments list (a visible one when chosen; a later-hidden one is kept) |
| Stage | Optional; from core's stages. Sets who sees the job (scope) and shows on the website as where the job is. Empty = whole school |
| Job title | Optional; from HR's job titles list. Not shown on the website; pre-fills the employee record on hiring |
| Employment type | Required: full-time, or part-time 4, 3 or 2 days a week (the employee's work systems, §3) |
| Openings | Whole number 1–50, default 1. Shown on the website ("2 openings") |
| Deadline | Optional date. The job accepts applications **until the end of that day on the school's clock** (Cairo). Empty = open until closed by hand |
| Description (English, Arabic) | **Plain text** with paragraphs and lines starting with "- " shown as bullets. Up to 5,000 characters each. **At least one language** is required to publish; the website shows the other language's text when one is missing, marked with its own language and direction |
| Requirements (English, Arabic) | Same rules as the description; optional |
| Questions | 0–10 per job (below) |
| Status | Draft · Open · Closed · Archived (below) |
| Published at, closed at, closed how (by hand / at the deadline), archived at | Set by the actions |

**Why plain text** (GUESS): the ERP and the website never render anyone's HTML, so there is nothing
to sanitise and nothing to keep up to date; the "- " bullets and paragraphs cover a job ad. Rich
text (bold, links) can come later as a small markdown subset rendered as React elements.

**Job question** — `recruitment_job_questions`: label (English, Arabic; both required, up to 200),
type (**short answer** up to 200 characters, **long answer** up to 2,000, **yes / no**), required
or optional, order. GUESS: once the job has its first application, questions can't be added,
removed, reordered, retyped or made required/optional (409 `JOB_QUESTIONS_LOCKED`); their labels may
still be corrected.

**Status** (GUESS):

```
Draft ──publish──▶ Open ──close (by hand, or the deadline passes)──▶ Closed ──archive──▶ Archived
  │                  ▲                                                  │
  └─delete           └──────────────────────reopen──────────────────────┘
```

- **Draft**: not on the website. Editable; deletable (it never had an application).
- **Open**: on the website; accepts applications while today (school clock) ≤ the deadline.
- **Closed**: off the website's list; its page says it no longer accepts applications. HR keeps
  working its applications. **Reopen** puts it back to Open: the deadline must then be empty or
  today or later (an earlier one → 400 `JOB_DEADLINE_PASSED`; HR picks a new one or clears it).
- **Archived**: read-only, off the website (its page is gone). Only a Closed job with **no
  application still in progress** (new, shortlisted, interview, offer) can be archived (409
  `JOB_HAS_OPEN_APPLICATIONS`, with the count; the screen offers "Reject the remaining N"). Archived
  never reopens; **Copy as new draft** makes a fresh draft with the same texts and questions.
- Editing: everything but the status may be edited in Draft, Open and Closed (questions as above);
  an edit to an open job shows on the website within a minute. Archived refuses edits (409
  `JOB_ARCHIVED`).
- **Openings filled**: when hired applications reach the openings, the job page says "All 2
  openings are filled" with **Close job**. Nothing closes by itself.

### Application — `recruitment_applications`

| Field | Rule |
|---|---|
| Reference | `APP-0001`, assigned in order, unique, never reused (like employee codes) |
| Job | The job applied to |
| Full name **(P)** | Required, 2–200 characters, one field (any language) |
| Phone **(P)** | Required; the employee phone rule (§3), stored as typed and as digits for matching |
| Email **(P)** | Required; up to 254 characters; matched lower-cased |
| National ID **(P)** | Optional; if given, 14 digits (the employee rule, §3; not unique here) |
| CV **(P)** | Required; one file, **PDF or Word (.docx), at most 5 MB**, checked by its content (Abuse below) |
| Note **(P)** | Optional, up to 1,000 characters ("Anything you'd like us to know") |
| Answers **(P)** | One per question of the job; required ones must be answered |
| Language | The website's language when applying (en / ar) |
| Consent | The time the box was ticked and the version of the privacy notice shown |
| Stage | New · Shortlisted · Interview · Offer · Hired · Rejected · Withdrawn |
| Rejection reason | Required when rejecting: not a fit · position filled · didn't attend the interview · declined by us after offer · other; optional note **(P)** up to 500. Never shown to the applicant |
| Applied again | Count and last date of later submissions with the same email or phone to the same job |
| Employee | The employee record created from it (hired only; at most one, unique) |
| Decided at | When it reached Hired, Rejected or Withdrawn |
| Deleted at | Set by the retention job |

**Notes** — `recruitment_application_notes` **(P)**: text up to 2,000, author, time. Append-only:
no edit, no delete (GUESS — they are the record of the decision; the retention job deletes them with
the application).

**Ratings** — `recruitment_application_ratings` **(P)**: 1–5 stars, one per person per application,
changeable or cleared by that person. The application shows the average and each person's stars.

**No stage-history table.** The pipeline's history is the audit log (§9), shown on the application's
History tab, as for employees and payroll runs. Its entries carry the application's **reference,
never the applicant's name** (Audit below), so the append-only log holds no personal data after the
application is deleted.

## The pipeline

### Stages and actions (GUESS)

| Stage | Actions shown | Moves to |
|---|---|---|
| **New** | Shortlist · Reject · Mark withdrawn | Shortlisted · Rejected · Withdrawn |
| **Shortlisted** | Move to interview · Reject · Mark withdrawn · Back to new | Interview · Rejected · Withdrawn · New |
| **Interview** | Make offer · Reject · Mark withdrawn · Back to shortlisted | Offer · Rejected · Withdrawn · Shortlisted |
| **Offer** | Mark hired · Mark withdrawn (the applicant declined) · Reject (we withdrew the offer) · Back to interview | Hired · Withdrawn · Rejected · Interview |
| **Hired** | Create employee record (until one exists) · Back to offer (only while no employee record exists) | Offer |
| **Rejected** / **Withdrawn** | Reopen (back to the stage it left) — until the retention job deletes it, and not on an archived job | The stage it left |

- Every action needs `recruitment.applications.manage` covering the job. Notes and ratings
  (`…review`) are open in every stage until deletion.
- **Interview** may carry an optional date and time and a place (text up to 200), shown on the
  application; no calendar, no invitation (GUESS — sending needs email, Planned).
- Moves are free in both directions only as listed; anything else is 409 `APPLICATION_MOVE_NOT_ALLOWED`.
- The job's status doesn't limit the pipeline: Closed jobs keep moving (that is the point of
  closing). An **archived** job's applications are read-only (they are all decided by then).
- **Withdrawn** is recorded by HR when the applicant says so (by phone, in person). The applicant
  has no way to withdraw online in this version (GUESS — needs a link sent by email, Planned).

### What a second click does

Every move sends the stage the screen showed (`fromStage`). The server, holding the application's
row lock:

- current stage = the requested target → **200, nothing written, no entry** (the double click, or
  a colleague who did the same move a second earlier); the screen shows the record as it is;
- current stage ≠ `fromStage` and ≠ target → **409 `APPLICATION_STAGE_CHANGED`** with the current
  stage and who moved it, "Mona moved this to Interview. Reload to see it." — nothing written;
- else the move happens.

Buttons are disabled while their request runs. **Mark hired** twice → the second is the no-op above.
**Create employee record** twice → the second sees an employee already linked: 409
`APPLICATION_ALREADY_LINKED` with the link; the first one's employee is the only one.

### Bulk reject

From the job's applications list: tick rows (or "Select all N matching", up to 200), **Reject
selected**, one reason (and optional note) for all. **All or nothing** (GUESS, like bulk renew):
any selected application already Hired, Rejected or Withdrawn, or moved since the list loaded → 409
`APPLICATIONS_NOT_REJECTABLE` with those references in `data`; nothing is rejected. One audit entry
per application. The archive refusal offers the same dialog pre-filled with "the remaining N".

### Duplicates (GUESS)

- **One application per job per email and per phone.** A submission whose email **or** phone
  matches a not-yet-deleted application to the same job (any stage, rejected included) creates
  nothing: the existing one gets "Applied again" (count + date), its CV and answers stay as they
  were, and the applicant sees **the same confirmation as a first application**.
- Why the same confirmation: anything else tells a stranger whether an email has applied, and
  replacing the CV would let anyone who knows an email overwrite someone's application. Someone who
  wants to change their CV contacts the school.
- Applying to **another** job is a new application. The application page lists "Other applications
  with this email or phone" (job, stage, date) to whoever may see those jobs.

## Hired → employee (GUESS)

- **Optional.** Marking an application **Hired** doesn't create anything. A hired application shows
  **Create employee record** to whoever holds `recruitment.applications.manage` and
  `hr.employees.create`, until one is linked.
- It opens the usual Add employee form, **pre-filled**: the name in the field of its script (Arabic
  letters → the Arabic name; else the English name; HR types the other), phone, email, national ID,
  and from the job its stage (main stage), department, job title and work system (from the
  employment type). Everything else (gender, date of birth, hire date, salary, insurance, payment
  method…) is HR's to fill, as for any new employee. All of §3's rules apply.
- Saving creates the employee **and** links it to the application in one transaction: the
  employee's own `hr.employee.create` entry and the application's `recruitment.application.employee_link`.
  A refusal (an invalid field, a national ID already used) leaves the application unlinked.
- **Hire date can't be in the future** (§3). Someone hired on 10 Feb who starts on 1 Mar gets the
  record on 1 Mar; the button waits until then. The application says "Hired — employee record not
  created yet".
- **What links back:** the application shows "Employee record: EMP-0123 · Name" (a link for whoever
  may open the employee). The employee's profile shows nothing about recruitment in this version
  (HR is below recruitment and doesn't read it); a link back belongs with the Planned employee
  documents tab, where the CV may also be copied.
- **Back to offer** is refused once an employee is linked (409 `APPLICATION_HAS_EMPLOYEE`).
- Hired applications are **never deleted** by the retention job (the person now works there).

## Notifications (§11) — GUESS

| Type | Who | When | Group | Goes away when |
|---|---|---|---|---|
| `recruitment.application.received` — "New application for Maths teacher" / "5 new applications for Maths teacher" | Holders of `recruitment.applications.manage` covering the job's stage | An application is submitted (not a duplicate) | One per job per school day | The application leaves **New** (resolved "done", "Shortlisted by Mona"), or is deleted |
| `recruitment.job.closed_at_deadline` — "Maths teacher closed at its deadline — 4 new applications to review" | Holders of `recruitment.jobs.manage` covering the job | The deadline job closes it | Per job | It is reopened or archived, or read |

- Category `reminder` (both can be turned off). In-app and push, like every type.
- Params carry the **job title** `{ en, ar }` and counts — **never an applicant's name, phone or
  email** (nothing personal on a lock screen, and nothing that outlives the retention rule in the
  notifications table).
- Subject `recruitment_job` with a `NotificationScopeResolver` registered by recruitment (the job's
  stage). The actor is the website, so nobody is excluded.
- **Applicant emails are Planned** (they need email sending, ARCHITECTURE → Notifications →
  Channels): "we received your application", "you were shortlisted / not selected". For now the
  applicant sees **only the on-screen confirmation**, which says the school will contact them by
  phone or email if shortlisted.

## Privacy — GUESS (the notice text needs the school's and a lawyer's check)

### The notice

Settings → Recruitment holds the notice in English and Arabic (up to 5,000 characters each, plain
text like job descriptions). Each save is a new **version** (a number); an application records the
version its applicant agreed to. The seed fills a generic text; the school's real one is entered at
setup — **never in code**. Generic default (English; the Arabic default says the same):

> **How we use your application.** We use the details and CV you send only to consider you for this
> job and, if you are hired, to prepare your employee record. Only the school's recruitment staff
> can see them. We don't share them outside the school or use them for anything else. If you are not
> selected, or you withdraw, we delete your application and CV **{retentionMonths} months** after
> that decision. To ask what we hold about you, to correct it or to have it deleted earlier, contact
> the school. This follows Egypt's Personal Data Protection Law (No. 151 of 2020).

`{retentionMonths}` is filled from the setting. The website shows it on `/<lang>/careers/privacy`
and links it from the consent line.

### The consent line

A required checkbox above Submit: "I agree that the school may use my details and CV to consider me
for this job, as described in the **privacy notice**." Unticked → the form can't be sent; the ERP
refuses a submission without `consent: true` (400).

### Retention and the deletion job

- **Setting** `recruitment.retention.months`: default **6**, whole months 1–36. Changing it applies
  to every application not yet deleted, on the next night.
- **Which applications:** **Rejected** or **Withdrawn**, whose decision date (school clock) plus N
  months is today or earlier. A day the month lacks counts as its last day (rejected 31 Aug, N = 6
  → due 28 Feb, or 29 Feb in a leap year; the probation rule, §3). Reopening an application stops
  its clock; a new decision starts it again.
- **Never deleted:** applications still in progress (on a closed job too — HR decides them first),
  and **Hired** ones.
- **The job** `recruitment.applications.purge`, nightly at **03:15** school time (advisory lock,
  `job_runs`, ARCHITECTURE → Scheduled jobs). For each due application, in its own transaction:
  delete the CV file (after the commit; a file that won't delete is reported and retried the next
  night through a `cv_pending_delete` mark), the answers, the notes, the ratings; clear name, phone,
  email, national ID, note, rejection note; set **deleted at**; resolve its open notifications; write
  **one audit entry** `recruitment.application.purge` (actor System, record = the reference).
- **What a deleted application leaves:** its reference, job, the stage it reached, its outcome
  (rejected with the reason category / withdrawn), applied, decided and deleted dates, language,
  "applied again" count. It still counts in the job's figures. On screen: "APP-0042 — deleted
  under the retention rule on 5 Aug 2027"; no actions; its History tab still lists the moves.
- **Earlier deletion on request** (the applicant asks): an HR manager rejects or marks withdrawn,
  then **Delete now** on the application (`recruitment.settings.edit` + `…applications.manage`),
  the same deletion with entry `recruitment.application.purge` and a reason. GUESS.
- Backups (ARCHITECTURE → Backups) still hold deleted applications until those backups age out;
  the notice's wording covers "delete" in that ordinary sense. OPEN for the lawyer.

### Who can open CVs

`recruitment.applications.view` covering the job's stage. CVs live in the new **sensitive** file
folder `recruitment-cvs` (registered by recruitment, `permission` + `canOpen` through the stored
link + `onOpen`): **each opening is an audit entry** `recruitment.application.cv_open`, like a
contract document. A PDF opens in a new tab (the files policy: `sandbox`, `nosniff`); a .docx is
always downloaded (`Content-Disposition: attachment`), never rendered. Outside that, 404. A deleted
application's CV opens for nobody. **Nothing is served publicly**: the website never serves or
links a CV, and the ERP's internal API has no route that returns one.

## Abuse

| Defence | Where | Rule (GUESS) |
|---|---|---|
| **Rate limits** | Website (per client IP from `CF-Connecting-IP`, trusted only from Cloudflare) | Pages 300 / min; form tokens 30 / 10 min; **submissions 20 / hour per IP and 3 / hour per IP + email**; all submissions together 300 / hour (protects the ERP's disk). Over → 429 page "Too many attempts. Try again in N minutes." A school's own Wi-Fi (an open day) shares one IP, hence 20, not 5 |
| | ERP (`website` bucket, the applicant IP the website forwards, trusted only with the key) | Backstop: submissions 40 / hour per applicant IP, 600 / hour in total; reads 600 / min |
| **Honeypot** | Website | A text field "Company website" hidden from people (off-screen, `aria-hidden`, `tabindex=-1`, `autocomplete=off`). Filled → the website shows the normal confirmation and sends nothing to the ERP |
| **Time check** | Website | The form fetches a signed token when it opens (HMAC-SHA-256 with the website's own `FORM_TOKEN_SECRET`; issued-at + job). Sent in **under 3 seconds** → treated as a bot (confirmation shown, nothing sent). **Older than 2 hours** or tampered → "This form expired. Your answers are kept — press Submit again." with a fresh token |
| **CAPTCHA** (optional, off) | Website | Setting `recruitment.captcha.enabled` (off). When on: **ALTCHA** — open source (MIT), self-hosted, proof-of-work, no third-party request, no cookies; the website issues and checks the challenge itself. Free alternative if ever needed: Cloudflare Turnstile (a third-party script and origin, so CSP and privacy-notice changes). No paid service |
| **CV checks** | Website (first, cheap) and ERP (authoritative) | At most 5 MB (the website refuses a larger `Content-Length` before reading; the ERP caps while streaming, 413 `FILE_TOO_LARGE`). Type by **content**, never the name: PDF = starts with `%PDF-`; .docx = a ZIP whose directory has `[Content_Types].xml` and `word/document.xml`, main part of the Word document type, **no `vbaProject.bin`** (macros), at most 1,000 entries and 50 MB uncompressed by the directory (a ZIP bomb is refused without unzipping). Old `.doc`, `.docm`, images, anything else → 400 `INVALID_FILE_TYPE`. Stored under a random UUID name, never the applicant's |
| **No public files** | Both | CVs in a sensitive ERP folder (above). The website stores nothing on disk |
| **Text limits** | Both | Every field has a maximum (above); the ERP's JSON part is at most 64 KB |

Virus scanning of CVs (ClamAV) is **OPEN** — not in this version; PDFs open in the browser's
sandboxed viewer and .docx files are only downloaded.

## The service key

- **What it is:** one random secret per school deployment per environment, at least 32 bytes
  (`openssl rand -base64 48`). Two env values:
  - the website: `ERP_SERVICE_KEY` (what it sends);
  - the API: `WEBSITE_SERVICE_KEY` (what it accepts) and, during a rotation only,
    `WEBSITE_SERVICE_KEY_NEXT`.
  The API's env validation refuses a key shorter than 32 bytes; **unset, the internal routes answer
  404** (the deployment has no website).
- **Sent as** `Authorization: Service <key>` on every call. The API compares SHA-256 digests with
  `timingSafeEqual`, against the current and the next key.
- **What it can do:** only the routes marked `@ServiceKey('website')` (below) — a third
  declaration beside `@Permission` / `@SignedIn` / `@Public`, checked by the same controller scan.
  Those routes accept nothing else (a signed-in user's cookie → 401), and no other route accepts
  the key. It is not a user: it holds no permission key.
- **Internal network only**, three layers: (1) Traefik's public router for the API never forwards
  `/internal/*` (a path rule; a request from outside gets the proxy's 404); (2) the route refuses a
  request whose socket peer isn't a private Docker address (loopback / unique-local / RFC 1918) or
  that carries Cloudflare's or Traefik's forwarding headers; (3) the key. Any failure → **401
  `SERVICE_KEY_INVALID`**, one answer for every cause, logged with the cause (never the key).
- **Issued** at a school's setup by whoever runs the server, stored in Coolify's env for both apps
  and named in `docs/SERVER.md` (never the value).
- **Rotated** yearly, when someone with server access leaves, or at once on a suspected leak:
  1. set `WEBSITE_SERVICE_KEY_NEXT` = new key on the API, redeploy it (both keys work);
  2. set `ERP_SERVICE_KEY` = new key on the website, redeploy it;
  3. move the new key into `WEBSITE_SERVICE_KEY`, clear `…_NEXT`, redeploy the API (the old key
     stops).
  No downtime, no ERP user signed out.
- **Audited as "the website":** every **write** made with the key (a submission, an "applied
  again") is an audit entry whose actor is the website — a new actor kind (`service`, name
  `website`), shown as "Careers website" / "موقع الوظائف" — with no IP and no device of the
  applicant (kept out of the append-only log on purpose). **Reads** (job lists, the school profile)
  are not audit entries, like every other read (§9); they are counted in the request log. GUESS —
  see Owner questions.

## The internal API contract (v1)

Base path `/internal/website/v1`. JSON unless stated. Every route: `@ServiceKey('website')`. Types
are zod schemas in `packages/shared/src/recruitment/website-api.ts` (both apps import them; the
website validates every answer it receives). Text fields come as `{ en, ar }` (either may be `null`
for descriptions). Errors use the usual envelope (`{ code, message, params }`, CONVENTIONS → Errors).

### `GET /school` — the school profile

```ts
type SchoolProfile = {
  name: { en: string; ar: string };
  defaultLanguage: 'en' | 'ar';
  logo: { version: string } | null;          // hash of the current logo; null = no logo
  address: { en: string | null; ar: string | null };   // Settings → School (for JSON-LD jobLocation)
  careersIntro: { en: string | null; ar: string | null };  // Settings → Recruitment
  privacyNotice: { en: string; ar: string; version: number; retentionMonths: number };
  captcha: { enabled: boolean };
};
```

### `GET /school/logo` — the logo bytes

PNG (SVG logos are already PNG, ARCHITECTURE → Uploads), `Content-Type: image/png`; 404 without a
logo. The website serves it at `/school-logo-<version>.png` (immutable, so Cloudflare caches it as a
static file).

### `GET /jobs?page&limit` — open jobs

Only jobs that are **Open and accepting today** (deadline empty or today or later on the school
clock), newest published first. `limit` ≤ 50, default 20.

```ts
type JobSummary = {
  publicId: string; slug: string;
  title: { en: string; ar: string };
  department: { en: string; ar: string };
  stage: { en: string; ar: string } | null;
  employmentType: 'FULL_TIME' | 'PART_TIME_4' | 'PART_TIME_3' | 'PART_TIME_2';
  openings: number;
  deadline: string | null;        // YYYY-MM-DD, the last day applications are accepted
  publishedAt: string;            // ISO instant
};
type JobsPage = { items: JobSummary[]; total: number; page: number; limit: number };
```

### `GET /jobs/:publicId` — one job

```ts
type JobDetail = JobSummary & {
  status: 'OPEN' | 'CLOSED';      // CLOSED also when the deadline passed but the nightly job hasn't run
  description: { en: string | null; ar: string | null };
  requirements: { en: string | null; ar: string | null };
  questions: { id: string; label: { en: string; ar: string };
               type: 'SHORT_TEXT' | 'LONG_TEXT' | 'YES_NO'; required: boolean }[];
  closedAt: string | null;
};
```

Draft, archived, deleted or unknown → **404 `JOB_NOT_FOUND`** (the same answer, so ids can't be
probed). A Closed job is answered for **30 days** after closing (its page says it's closed, and is
`noindex`), then 404 (GUESS).

### `POST /jobs/:publicId/applications` — submit

`multipart/form-data`, two parts in this order: `application` (JSON, ≤ 64 KB) then `cv` (the file).
Header `X-Applicant-Ip` (the website's view of the client IP; used for the ERP's rate limit only,
never stored).

```ts
type ApplicationSubmit = {
  fullName: string; phone: string; email: string; nationalId?: string | null;
  note?: string | null;
  answers: { questionId: string; value: string | boolean }[];
  consent: true; privacyNoticeVersion: number;
  language: 'en' | 'ar';
};
type ApplicationReceived = { received: true };   // 201, also for a duplicate
```

| Answer | When |
|---|---|
| 201 `{ received: true }` | Stored, or a duplicate (Duplicates above) |
| 400 `VALIDATION_FAILED` (`params.fields`) | A field breaks its rule; a required answer missing; an answer to a question not on the job; `consent` not true |
| 400 `PRIVACY_NOTICE_CHANGED` | `privacyNoticeVersion` isn't the current one (the notice changed while the form was open; the website reloads the notice and asks again) |
| 400 `INVALID_FILE_TYPE` · 413 `FILE_TOO_LARGE` | The CV (Abuse above) |
| 404 `JOB_NOT_FOUND` | As for GET |
| 409 `JOB_NOT_ACCEPTING` | Closed, or past the deadline on the school clock, at the moment of saving |
| 429 `TOO_MANY_REQUESTS` (`params.count` seconds) | The ERP's backstop limits |
| 401 `SERVICE_KEY_INVALID` | Never reaches the applicant: the website logs it, reports it and shows "We couldn't send your application right now" |

The submission writes the application, its answers, the CV, the audit entry and the notification
in **one transaction**; the CV file is written before it and deleted on rollback
(`AfterCommit.onRollback`), so no file is left without a record.

### Never exposed

Internal notes, ratings, stages, counts of applicants (per job or in total), who created or edited a
job, internal ids (department, stage, job title — only their names), drafts, archived jobs, any
applicant's data (no route reads an application back), CVs, settings beyond the profile above.
A test (`website-api.e2e-spec.ts`) asserts each answer's keys exactly.

## The website (`apps/website`)

Architecture details: `docs/ARCHITECTURE.md` → Public website. In short:

- **Next.js 16 app router**, its own app and Docker image, the fourth Coolify app per environment.
- **Routes**: `/` → `/<school default language>/careers` (until the rest of the website exists);
  `/<lang>/careers` (open jobs); `/<lang>/careers/<publicId>-<slug>` (the job and its form);
  `/<lang>/careers/<publicId>-<slug>/thanks` (the confirmation); `/<lang>/careers/privacy`;
  `/sitemap.xml`, `/robots.txt`, `/health`. `<lang>` is `en` or `ar` (`dir="rtl"` for Arabic).
- **Folders**: `src/app` (routes only), `src/modules/careers` (pages, components, `apis.ts` —
  server-only calls), `src/shared` (UI kit, layout: header with the school's name and logo, footer,
  language switch), `src/lib` (`erp.ts`: the one server-only client holding the key; security
  headers; error tracking). **No `core/`**: in `apps/web` it is the business foundation (sign-in,
  permissions, notifications), which the website doesn't have. Later website parts (home, about,
  news, admissions) are new `modules/`.
- **No cookies, no analytics, no third-party script** (GUESS): nothing to consent to; the language
  is in the address.
- **SEO**: indexable job pages with `JobPosting` structured data (JSON-LD: title, description,
  `datePosted`, `validThrough` = the deadline's end of day in Cairo, `employmentType`
  `FULL_TIME` / `PART_TIME`, `hiringOrganization` with the school's name and logo, `jobLocation` with
  the school's address and `addressCountry: EG`, `directApply: true`); `hreflang` pairs; canonical
  addresses from `PUBLIC_BASE_URL`; a sitemap of open jobs; Closed job pages `noindex` and out of
  the sitemap; dev and testing websites `noindex` everywhere and behind basic auth.
- **Caching**: the website's server keeps the ERP's answers (school profile, job list, job pages)
  for **60 seconds** in Next's data cache — the same for every visitor, as none of them is
  per-person; submissions are never cached. **Cloudflare caches only static files**, as for the
  ERP (ARCHITECTURE → Network and speed): the rule stays one rule for every hostname. Pages stay
  dynamic so each carries its CSP nonce. A Cloudflare page cache can be added later if traffic ever
  needs it (it would need a hash-based CSP).

## Flows

### F1 — HR posts a job

1. Recruitment → Jobs → **New job**. HR fills the form (Entities). **Save draft** → Draft (entry
   `recruitment.job.create`).
2. **Publish** (from the job page or the form's **Publish**): checked — both titles, department,
   employment type, openings, a description in at least one language, deadline empty or today or
   later. Missing → the form's field errors (400 `VALIDATION_FAILED`); a past deadline → 400
   `JOB_DEADLINE_PASSED`. OK → Open, published now (`recruitment.job.publish`).
3. Within 60 s the job is on the website's list. The job page in the ERP shows **Copy link** (the
   public address in each language).
- Failure: a second Publish click → already Open: 200 no-op. Publishing an Archived job → 409
  `JOB_ARCHIVED`. Someone without `recruitment.jobs.manage` sees no buttons (and 403 if forced).

### F2 — An applicant applies

1. Opens `/<lang>/careers`, picks a job, reads it, scrolls to the form (or **Apply**).
2. The form loads a token (time check). If CAPTCHA is on, the ALTCHA widget solves in the background.
3. Fills name, phone, email, optional national ID, picks a CV (the browser refuses other types and
   > 5 MB at once, with the reason), answers the questions, optional note, ticks consent.
4. **Submit** → the website's route handler: same-origin check, size by `Content-Length`, honeypot,
   token age, rate limits, CAPTCHA (when on), then streams to the ERP.
5. 201 → `/thanks`: "Thank you — we received your application for Maths teacher. If you're
   shortlisted, we'll contact you by phone or email." No reference number, no tracking.
- **Failures** (the typed answers are kept in the page; only the file must be picked again after a
  reload):
  - field errors → shown under each field (the ERP's `params.fields`, translated);
  - CV wrong type or too big → under the CV field;
  - the job closed meanwhile (409) → "Sorry — this job stopped accepting applications." and a link
    to the open jobs;
  - notice changed (400 `PRIVACY_NOTICE_CHANGED`) → the new notice is shown, consent unticked;
  - 429 → "Too many attempts. Try again in N minutes.";
  - form expired → fresh token, "Press Submit again.";
  - the ERP unreachable, 5xx or 401 → "We couldn't send your application right now. Please try again
    in a few minutes." (reported to error tracking with codes only);
  - a second Submit click → the button is disabled while sending; a real second request is a
    duplicate → the same confirmation.

### F3 — HR works through applications

1. HR gets "3 new applications for Maths teacher" (bell / push), opens the job's **Applications**
   tab: stage tabs with counts (New 3 · Shortlisted 0 · …), a server-paged table (reference, name,
   applied, rating, stage, "applied again" marker), search by name, email, phone or reference.
2. Opens one: details, answers, **Open CV** (recorded), notes, ratings, other applications by the
   same contact, History. Moves it (actions above). The notification item resolves when it leaves
   New.
3. Bulk reject the rest; mark one hired; **Create employee record** (F4).
- Failures: someone else moved it (409, reload); no scope → "We couldn't find that page" (404);
  application deleted meanwhile → read-only "deleted" view.

### F4 — Hired → employee

As in "Hired → employee" above: Create employee record → the pre-filled form → Save → employee
created and linked → the application shows the link. Failures: the form's usual refusals; the
hire-date rule; a second save → 409 `APPLICATION_ALREADY_LINKED`.

### F5 — The deadline passes

1. On the deadline day the job accepts until 23:59:59 Cairo; the ERP checks the school clock on
   each submission, so a late submission is refused even before the nightly job runs.
2. `recruitment.jobs.close_due` at **00:05** school time closes every Open job whose deadline was
   yesterday or earlier: status Closed, closed how = at the deadline, one entry
   `recruitment.job.close` (actor System) per job, the `closed_at_deadline` notification.
3. The website stops listing it within 60 s (the list already filters on the deadline, so it drops
   at midnight even if the job runs late).

### F6 — Retention

Nightly at 03:15 (Privacy above). A run that fails is recorded in `job_runs` and reported; the next
night catches up (due = today **or earlier**).

## Audit (§9) — action keys

| Action | When | Record | Notes |
|---|---|---|---|
| `recruitment.job.create` / `update` / `delete` / `copy` | Draft created, edited, deleted; copied | job (both titles) | Changed fields only; descriptions as "changed" (long text) |
| `recruitment.job.publish` / `close` / `reopen` / `archive` | Status actions; `close` also by the deadline job (System) with `how: deadline` | job | Status before → after |
| `recruitment.application.submit` | A new application | application (**reference only**) | Actor: website. Job and "consent version"; no personal field |
| `recruitment.application.applied_again` | A duplicate | application | Actor: website. Count before → after |
| `recruitment.application.move` | Any stage move (incl. back, shortlisting, interview, offer, hired) | application | Stage before → after; interview date/place as "set" |
| `recruitment.application.reject` / `withdraw` / `reopen` | Those actions (bulk: one entry each) | application | Reason category; the note as "added" |
| `recruitment.application.note_add` / `rate` | A note; a rating set or cleared | application | Count / stars of that person, never the note's text |
| `recruitment.application.employee_link` | Employee created from it | application | The employee (code + names) |
| `recruitment.application.cv_open` | Each CV opening | application | Like `hr.contract.document_open` |
| `recruitment.application.purge` | Retention or "Delete now" | application | Actor System (or the person); the rule or reason |
| `recruitment.settings.update` | Settings → Recruitment | settings | Through `SettingsService.setValues`, owner `recruitment` |

Activity's search finds an application by its reference, and by the applicant's name or email
**while it isn't deleted** (a live search resolver, like the employee code) — after deletion, by
its reference only.

## Settings (§7) — GUESS

| Setting | Default | Range |
|---|---|---|
| `recruitment.retention.months` | 6 | 1–36 whole months |
| `recruitment.privacyNotice.en` / `.ar` (+ version) | Generic text (seed) | 1–5,000 characters each |
| `recruitment.careersIntro.en` / `.ar` | Empty | up to 1,000 characters each |
| `recruitment.captcha.enabled` | Off | on / off |

Fixed in code (not settings): the stages, the 5 MB CV limit and PDF/DOCX types, the 10-question
limit, the rate limits (env values like the ERP's).

## Edge cases

1. Deadline today, submitted 23:59:58 Cairo → accepted; 00:00:01 → 409 `JOB_NOT_ACCEPTING`, even
   if `close_due` hasn't run.
2. Job closed by hand while an applicant has the form open → their submit gets 409; the website
   shows "stopped accepting".
3. Job reopened with its old, past deadline → 400 `JOB_DEADLINE_PASSED`; with a new deadline or
   none → Open.
4. Archive with applications in progress → 409 `JOB_HAS_OPEN_APPLICATIONS` (count); with only
   decided ones (hired without an employee record included) → archived.
5. A duplicate by email with a different phone, or by phone with a different email → duplicate
   (either matches). A duplicate of a **deleted** application → a new application.
6. Same person, two jobs → two applications, each its own pipeline; each lists the other.
7. Questions edited after the first application → only label corrections; anything else 409.
8. An answer to a question not on the job, or a yes/no answered with text → 400.
9. A renamed `.exe` as `cv.pdf` → 400 `INVALID_FILE_TYPE`; a `.docm` renamed `.docx` → refused
   (macros); a 6 MB PDF → 413; a ZIP bomb disguised as .docx → refused by its directory.
10. Stage head of Primary opens an application to a KG job → 404; to a job with no stage → 404.
11. A job's stage is changed from KG to Primary → its applications move with it (KG's head loses
    them, Primary's gains them), as notifications re-check scope on read (§11).
12. Two HR users shortlist and reject the same application at once → one wins; the other gets 409
    `APPLICATION_STAGE_CHANGED`.
13. Bulk reject of 50 where one was hired a second ago → 409 with that reference; none rejected.
14. Mark hired, then Back to offer (no employee yet) → allowed; after the employee exists → 409.
15. Create employee with a national ID that an existing employee has → the employee form's usual
    refusal; the application stays unlinked.
16. Rejected on 31 Aug 2027, N = 6 → deleted on the night of 29 Feb 2028 (leap); rejected 5 Feb
    2027 → 5 Aug 2027.
17. Reopened on day 170 of 182 → the clock stops; rejected again → a new 6 months from then.
18. Retention changed from 6 to 3 months → the next night deletes everything now past 3 months
    (the notice's text updates by itself through `{retentionMonths}`).
19. The CV file can't be deleted (disk error) → the record is still cleared, the file is marked
    and retried the next night, the failure reported.
20. An ERP user applies to their own school (linked employee's email) → their own application
    can't be moved, rated or noted by them (409 `OWN_APPLICATION`).
21. The service key is missing on the API → `/internal/*` is 404; wrong on the website → 401,
    reported; during rotation both keys work.
22. A request to `/internal/website/v1/jobs` from the internet → the proxy's 404 (never reaches the
    API); one forged inside with a forwarding header → 401.
23. A signed-in ERP user calls `/internal/…` with their cookie → 401; the key on `/hr/employees` →
    401 (it isn't a session).
24. Honeypot filled → confirmation, nothing stored, no entry; sent 1 s after the form opened → same.
25. The school changes its logo → the website shows the new one within a minute (new version, new
    address).
26. The privacy notice is edited while someone fills the form → 400 `PRIVACY_NOTICE_CHANGED`,
    they read the new one and tick again.
27. A notification for a deleted application → resolved by the purge; the group's count drops.
28. Openings 2, hired 2 → "All 2 openings are filled" with Close job; nothing automatic; hiring a
    third is allowed.
29. Daylight saving: Cairo's clock changes (Egypt observes summer time) → deadlines and jobs use the
    school-clock helpers (`schoolDayOf`), never server UTC dates.

## Out of scope (this version)

- Applicant emails, SMS or WhatsApp (Planned with email sending); applicant accounts, status
  tracking, online withdrawal.
- Interview scheduling with calendars or invitations; scorecards per criterion; multiple CV files
  or other documents (certificates).
- General applications without a job ("send us your CV"). OPEN for the school.
- Internal-only jobs, referrals, job boards (LinkedIn, Wuzzuf) syndication beyond structured data.
- Salary ranges on the website.
- Virus scanning of CVs (OPEN).
- The rest of the school website (home, about, news, admissions) — later parts of `apps/website`.
- A link from the employee profile back to the application; copying the CV into employee
  documents (with the Planned employee documents tab).
- Reports (time to hire, source of applicants).
- Feature flags (wait for a second school, BUILD_LOG → Next up): recruitment is on wherever the
  website's key is set; the menu follows permissions.

## Owner questions (before building)

1. **"Every call audited as the website actor"**: we record every **write** (submission, applied
   again) with the website as actor, but not reads (job lists, the school profile), which §9 never
   records and which would fill the append-only log with page views. OK?
2. **Retention 6 months** for rejected and withdrawn applications — or 12?
3. **Hired → employee optional** (a button, not automatic) and no link on the employee profile yet — OK?
4. **Plain-text descriptions** (paragraphs and "- " bullets), not rich text — OK?
5. **Duplicates show the normal confirmation** and change nothing — OK?
6. **Stage heads see and rate their stage's applications** — or HR only?
7. **Domains**: `careers.<school-domain>` needs one DNS record from the school's IT; dev and testing
   websites go under the existing `*.erp` record (`website-dev.erp.…`, `website-testing.erp.…`).
8. **CAPTCHA**: build the ALTCHA switch now (off), or only if spam appears?

## Questions for the school's HR (in Arabic)

أسئلة قصيرة لقسم شؤون الموظفين — فقط ما لا يمكن تغييره من الإعدادات لاحقًا:

1. ما مراحل التوظيف عندكم اليوم؟ اقترحنا: طلب جديد ← قائمة مختصرة ← مقابلة ← عرض عمل ← تم التعيين (أو مرفوض / انسحب المتقدّم). هل ينقص شيء، مثل اختبار تحريري أو حصة تجريبية؟
2. هل تريدون أن يطلب النموذج الرقم القومي من المتقدّم، أم يكفي الاسم والهاتف والبريد والسيرة الذاتية؟
3. هل تحتاجون أوراقًا أخرى مع الطلب غير السيرة الذاتية (شهادات، صورة شخصية)؟
4. هل يرى رئيس المرحلة طلبات وظائف مرحلته ويقيّمها، أم قسم شؤون الموظفين فقط؟
5. كيف تتواصلون مع المتقدّمين اليوم (هاتف، واتساب، بريد)؟ وهل تُبلغون المرفوضين؟
6. هل يمكن للشخص أن يتقدّم لأكثر من وظيفة في الوقت نفسه؟
7. هل تقبلون طلبات عامة دون وظيفة معلنة ("أرسل سيرتك الذاتية")؟
8. من في المدرسة يراجع نص إشعار الخصوصية قبل نشره؟
