# Recruitment — test scenarios (draft, 2026-12-03)

Written from the docs only, without reading any code. Source of truth: the spec
`docs/specs/2026-12-03-recruitment.md` and the business sections. Each scenario names the lines it
comes from:

- `spec:N` — `docs/specs/2026-12-03-recruitment.md`, line N
- `§12:N` — `docs/business/12-recruitment.md` · `§2:N` — `02-roles.md` · `§3:N` — `03-employees.md`
  · `§9:N` — `09-audit.md` · `§11:N` — `11-notifications.md`

All times are **school time (Cairo)** unless marked UTC. Egypt is on summer time (UTC+3) from
30 Apr 2027 to 28 Oct 2027, and on UTC+2 otherwise (spec:659). "Today" is set by a fake clock.

Cast used throughout: **Hana** (HR manager), **Mona** and **Karim** (HR officers), **Dr. Adel**
(principal), **Laila** (stage head of Primary, linked to an employee whose main stage is Primary),
**Sami** (stage head of KG), **Admin** (System admin). Jobs: **Maths teacher** (stage Primary),
**KG assistant** (stage KG), **Accountant** (no stage).

Where a step depended on something the docs didn't settle, the scenario said **(assumed — see gap
G-n)**. **The lead decided all 23 gaps on 2026-12-03** (spec → "Answers to the blind scenarios'
gaps"); every such step now follows the decision and names it as **(decided — G-n)**. The `spec:N`
line numbers refer to the spec as first drafted (commit `29ac192`); the decisions moved its lines
since. The closed-job error code is now `JOB_CLOSED` (was `JOB_NOT_ACCEPTING`).

---

## A. Job lifecycle

### 1. `job_publish_validates_fields_and_deadline`
- **Given** today is 11 Jan 2027 and Mona saved a draft "Maths teacher" with the English title only,
  no description and deadline 10 Jan 2027 (entry `recruitment.job.create`).
- **When** she presses Publish; then adds the Arabic title and an English description and publishes
  again; then sets the deadline to 11 Jan 2027 and publishes; then presses Publish once more.
- **Then**
  - the first publish → 400 `VALIDATION_FAILED` with the Arabic title and the description under
    their fields;
  - the second → 400 `JOB_DEADLINE_PASSED`;
  - the third → Open, published at = now, entry `recruitment.job.publish` (Draft → Open);
  - the fourth → 200, nothing written, no second entry.
  - While it was a draft, the website's `GET /jobs/:publicId` answered 404 `JOB_NOT_FOUND`. A
    second draft that never had an application can be deleted (`recruitment.job.delete`).
- **From** spec:110-114, spec:510-519, spec:582-583, §12:31-34

### 2. `deadline_is_last_day_2359_accepted_0001_refused`
- **Given** "Maths teacher" is Open with deadline **30 Jun 2027**, and `recruitment.jobs.close_due`
  has not run yet.
- **When** one submission is saved at 30 Jun 2027 23:59:00 Cairo (20:59 UTC); another at
  1 Jul 2027 00:01 Cairo (21:01 UTC on 30 Jun); and the website calls `GET /jobs` and
  `GET /jobs/:publicId` at 00:01.
- **Then**
  - the first → 201 `{ received: true }`, application stored;
  - the second → 409 `JOB_CLOSED`, nothing stored, no CV left on disk;
  - at 00:01 `GET /jobs` no longer lists the job, and `GET /jobs/:publicId` answers
    `status: 'CLOSED'` with `closedAt` = 30 Jun 2027 23:59:59.999 Cairo while the job row is still
    Open — never a null `closedAt` (decided — G-11).
  - Deciding by a UTC date would wrongly accept the 00:01 submission (it is still 30 Jun in UTC).
  - A submission whose request started at 23:59:58 but is saved at 00:00:02 → 409 (judged "at the
    moment of saving").
- **From** spec:89, spec:115, spec:403, spec:424, spec:461, spec:565-566, spec:612-613, spec:659

### 3. `deadline_job_closes_at_0005_and_notifies`
- **Given** on 1 Jul 2027 at 00:05:
  - job A ("Maths teacher") has deadline 30 Jun 2027 and 4 applications in New;
  - job B has deadline 1 Jul 2027;
  - job C has no deadline.
- **When** `recruitment.jobs.close_due` runs.
- **Then**
  - job A → Closed, closed how = at the deadline, closed at = **30 Jun 2027 23:59:59.999** (the end
    of its deadline day, decided — G-11);
  - one entry `recruitment.job.close` (actor System, `how: deadline`, Open → Closed);
  - Hana, Mona and Karim (holders of `recruitment.jobs.manage` covering Primary) get
    `recruitment.job.closed_at_deadline`: "Maths teacher closed at its deadline — 4 applications
    still in progress", with no applicant name. The count is everything in progress, New through
    Offer (decided — G-16): had one of the 4 been in Interview, it would still read 4.
  - Jobs B and C are untouched.
  - If the run fails that night and only runs on 2 Jul, it closes A then ("yesterday or earlier").
  - The website stops listing A within 60 s of the run (in fact it already dropped at midnight).
- **From** spec:249, spec:567-571, spec:575-576, §12:35-37

### 4. `reopen_closed_job_needs_a_valid_deadline`
- **Given** job A was closed at its deadline 30 Jun 2027, and the closed-at-deadline notification is
  unread; today is 5 Jul 2027.
- **When** Mona reopens it keeping the deadline 30 Jun; then reopens it with deadline 31 Jul 2027.
- **Then**
  - the first → 400 `JOB_DEADLINE_PASSED`, still Closed;
  - the second → Open, entry `recruitment.job.reopen` (Closed → Open);
  - the closed-at-deadline notification goes away;
  - the job is back on the website's list within 60 s.
  - Reopening with the deadline cleared would also succeed.
- **From** spec:116-118, spec:249, spec:583, spec:615-616, §12:32-33

### 5. `archive_refused_while_applications_in_progress`
- **Given** job A is Closed (1 Aug 2027) with these applications:
  - 2 New, 1 Interview, 1 Offer;
  - 3 Rejected, 1 Withdrawn;
  - 1 Hired without an employee record.
- **When** Hana archives it; then uses the offered "Reject the remaining 4" (reason "position filled")
  and archives again; then creates the hired applicant's employee record and archives a third time;
  then tries to edit its title, to publish it, to add a note to one of its applications and to
  reopen its withdrawn one.
- **Then**
  - the first archive → 409 `JOB_HAS_OPEN_APPLICATIONS` with count 4;
  - the bulk reject rejects all 4 (4 `recruitment.application.reject` entries);
  - the second archive → 409 `JOB_HAS_HIRES_WITHOUT_EMPLOYEE` with count 1, "1 hired applicant has
    no employee record yet — create it first" (decided — G-1);
  - after the employee record exists, the third archive → Archived, archived at set, entry
    `recruitment.job.archive`;
  - the edit → 409 `JOB_ARCHIVED`, and the publish → 409 `JOB_ARCHIVED`; the note and the reopen →
    409 `JOB_ARCHIVED` too — an archived job is fully read-only (decided — G-1);
  - the website's `GET /jobs/:publicId` → 404 `JOB_NOT_FOUND`;
  - there is no Reopen action.
- **From** spec:119-125, spec:207, spec:518, spec:617-618, §12:33-34

### 6. `copy_archived_job_and_question_lock`
- **Given** archived job A has 3 questions; a separate Open job D received its first application on
  2 Mar 2027.
- **When** Hana uses **Copy as new draft** on A (2 Aug 2027) and on Open job D (deadline 31 Aug
  2027); Mona adds a 4th question to D, makes D's question 2 required, and fixes a typo in D's
  question 1 label.
- **Then**
  - a new Draft with a new public id, the same titles, department, stage, job title, employment
    type, openings, descriptions, requirements and 3 questions; **no deadline** and no applications
    and no status dates; entry `recruitment.job.copy`;
  - copying the Open job D works the same: a Draft with D's fields, its deadline cleared, none of
    its applications (decided — G-17: any status can be copied);
  - A is unchanged and still Archived;
  - on D, adding and making required → 409 `JOB_QUESTIONS_LOCKED`, but the label fix → saved
    (`recruitment.job.update`).
  - The copy's deadline is empty (decided — G-17).
- **From** spec:100-104, spec:122, spec:582, spec:623, §12:40-41

## B. What the website sees

### 7. `website_lists_only_open_accepting_jobs_without_internal_fields`
- **Given** on 10 Mar 2027 at 10:00 the school has:
  - "Maths teacher", Open, published 2 Mar, deadline 31 Mar, 2 openings, job title "Teacher";
  - "Accountant", Open, published 5 Mar, no deadline;
  - "Science teacher", Open with deadline 9 Mar (close_due not run yet);
  - a Draft, a Closed and an Archived job.
- **When** the website calls `GET /jobs?page=1&limit=20`.
- **Then**
  - items are exactly [Accountant, Maths teacher] (newest published first), `total: 2`;
  - each item has exactly the `JobSummary` keys: `openings: 2` and `deadline: "2027-03-31"`;
    department and stage as `{ en, ar }` names;
  - no job title, no department/stage ids, no applicant count, no creator or editor.
  - `limit=51` is refused or capped at 50 (≤ 50).
  - `website-api.e2e-spec.ts` asserts the exact key sets.
- **From** spec:401-418, spec:469-474, §12:45-47

### 8. `website_job_page_language_fallback_and_openings`
- **Given** "Maths teacher" has an Arabic description only, English and Arabic requirements, and
  2 openings.
- **When** a visitor opens `/en/careers/<publicId>-maths-teacher` and
  `/en/careers/<publicId>-wrong-slug`.
- **Then**
  - `GET /jobs/:publicId` returns `description: { en: null, ar: "…" }`;
  - the English page shows the Arabic description marked `lang="ar"` and `dir="rtl"`;
  - the page shows "2 openings" and never how many applied;
  - the wrong slug redirects to the right one;
  - the page carries `JobPosting` JSON-LD with `validThrough` = 31 Mar 2027 23:59:59 Cairo,
    `employmentType: FULL_TIME` and `directApply: true`;
  - no cookie is set and no third-party script loads.
- **From** spec:82, spec:88, spec:90, spec:491-498, §12:28-30, §12:45-47, §12:59

### 9. `website_closed_job_page_kept_30_days_then_gone`
- **Given** "Maths teacher" was closed by hand on 1 Jul 2027.
- **When** the website asks for it on 15 Jul 2027, on 31 Jul 2027, on 1 Aug 2027 and on 5 Aug 2027,
  and asks for a draft's public id and a made-up id.
- **Then**
  - on 15 Jul and on 31 Jul (the 30th calendar day after the closing day, Cairo) → answered,
    `status: 'CLOSED'`, `closedAt` = 1 Jul; the page says it no longer accepts applications, is
    `noindex` and is out of the sitemap and the list (decided — G-11);
  - on 1 Aug and on 5 Aug → 404 `JOB_NOT_FOUND`;
  - had Mona reopened it on 10 Jul, it would be Open again (no closed page, `closedAt` cleared), and
    a later close would start a new 30 days (decided — G-11);
  - the draft and the unknown id → the very same 404 body.
- **From** spec:115-116, spec:420-435, spec:497

## C. Application intake

### 10. `submission_requires_fields_consent_and_current_notice`
- **Given** "Maths teacher" is Open, with a required yes/no question. The privacy notice is at
  version 3.
- **When** the website submits:
  - (a) with no phone, national ID "1234567890123" (13 digits), consent false, and the yes/no
    answered "maybe";
  - (b) everything valid but `privacyNoticeVersion: 2` (Hana saved the notice while the form was
    open);
  - (c) everything valid with version 3.
- **Then**
  - (a) → 400 `VALIDATION_FAILED` with `params.fields` naming phone, nationalId, consent and the
    answer; nothing stored, no file left, no entry;
  - (b) → 400 `PRIVACY_NOTICE_CHANGED`; the website shows the new notice with consent unticked;
  - (c) → 201, application `APP-0001` in New, consent time and version 3 recorded, language set;
    one entry `recruitment.application.submit` (reference only, job and consent version).
  - On the website, the Submit of an unticked form never leaves the browser.
- **From** spec:135-143, spec:283-285, spec:444-458, spec:584, spec:624, spec:654-655, §12:48-50

### 11. `cv_checked_by_content_and_size`
- **Given** "Maths teacher" is Open.
- **When** applicants submit these CVs:
  - (a) a 4.8 MB valid PDF;
  - (b) a 6 MB PDF;
  - (c) `notepad.exe` renamed `cv.pdf`;
  - (d) a `.docm` with `vbaProject.bin` renamed `cv.docx`;
  - (e) an old `.doc`;
  - (f) a ZIP that claims to be `.docx` whose directory lists 80 MB uncompressed;
  - (g) a valid `.docx`.
- **Then**
  - (a) and (g) → 201, each stored under a random UUID name (not "cv.pdf");
  - (b) → refused by the website from `Content-Length` before reading; if forced to the ERP →
    413 `FILE_TOO_LARGE` while streaming;
  - (c), (d), (e) → 400 `INVALID_FILE_TYPE`;
  - (f) → refused from the directory, without unzipping;
  - for every refusal: no application, no file on disk.
- **From** spec:139, spec:332, spec:463-467, spec:625-626, §12:48-49

### 12. `duplicate_by_email_or_phone_marks_applied_again`
- **Given** APP-0007 applied to "Maths teacher" on 3 Mar 2027 with email `Nour@Mail.com` and
  phone 01001234567. It was rejected on 6 Mar.
- **When**
  - on 8 Mar someone submits to the same job with `nour@mail.com`, a different phone and a new CV;
  - on 9 Mar someone submits with phone `+20 100 123 4567` and a different email;
  - on 9 Mar the same email applies to "Accountant".
- **Then**
  - the 8 Mar submission → 201, the same `/thanks` page as a first application; no new application;
    APP-0007's applied-again count = 1 (8 Mar); its CV, answers and stage (Rejected) are unchanged;
    entry `recruitment.application.applied_again` (actor website, 0 → 1); no "new application"
    notification;
  - the first 9 Mar submission → the same, count 2 (9 Mar): `+20 100 123 4567` and `01001234567`
    are one phone once normalised to `+20` (decided — G-10);
  - each answer is byte-for-byte the 201 a new application gets (decided — G-9);
  - APP-0007's retention clock still counts from 6 Mar — "applied again" doesn't restart it
    (decided — G-8);
  - "Accountant" → a new application APP-0008 with its own pipeline; APP-0007 and APP-0008 each
    list the other under "Other applications with this email or phone" for those who may see both
    jobs.
- **From** spec:137, spec:146, spec:209-219, spec:248, spec:451, spec:585, spec:620-622,
  §12:54-58

### 13. `job_closed_while_applicant_has_form_open`
- **Given** an applicant opened "Maths teacher"'s form at 14:00 on 12 Jul 2027.
- **When** Mona closes the job by hand at 14:10, and the applicant submits at 14:20.
- **Then**
  - 409 `JOB_CLOSED`;
  - the website shows "Sorry — this job stopped accepting applications." and a link to the open
    jobs; the typed answers stay in the page;
  - nothing stored, and the CV file written before the transaction is deleted on rollback.
  - The job page may still be listed up to 60 s after the close (the website's cache); the refusal
    comes from the ERP.
- **From** spec:461, spec:465-467, spec:499-501, spec:531-536, spec:614

## D. Abuse

### 14. `honeypot_filled_shows_confirmation_and_sends_nothing`
- **Given** a bot fills every field including the hidden "Company website".
- **When** it submits.
- **Then**
  - the website shows the normal confirmation;
  - no request reaches the ERP, no application, no entry, no notification.
  - The field is off-screen with `aria-hidden`, `tabindex=-1` and `autocomplete=off`, so a
    screen-reader user never fills it.
- **From** spec:329, spec:651

### 15. `form_token_too_fast_or_older_than_2_hours`
- **Given** forms opened (token issued) at 10:00:00 on 14 Oct 2027.
- **When**
  - (a) one is submitted at 10:00:02;
  - (b) one at 10:00:04;
  - (c) one at 12:00:30;
  - (d) one with a token whose job id was edited.
- **Then**
  - (a) → treated as a bot: confirmation shown, nothing sent;
  - (b) → sent normally;
  - (c) and (d) → "This form expired. Your answers are kept — press Submit again." with a fresh
    token; pressing Submit again (≥ 3 s later) → sent, 201.
  - Boundaries (decided — G-12): sent at exactly 10:00:03.000 (3,000 ms) → sent; at 10:00:02.999 →
    bot. Sent at exactly 12:00:00.000 (7,200 s) → sent; at 12:00:01 → expired.
- **From** spec:330, spec:539, spec:651

### 16. `rate_limits_per_ip_and_per_ip_email_on_school_wifi`
- **Given** on 14 Oct 2027 (open day), 25 different people apply from the school's Wi-Fi, one public
  IP 41.x.x.x, between 10:00 and 10:50; and one person on another IP submits 4 times in an hour with
  the same email (to different jobs).
- **When** the website applies its limits, with the client IP taken from `CF-Connecting-IP`.
- **Then**
  - all 25 from 41.x.x.x → sent: the per-IP limit is **60 per hour**, a setting (decided — G-22);
  - had 61 people applied from that IP within one sliding hour (the last 60 minutes, not the clock
    hour — decided — G-12), the 61st → 429 page "Too many attempts. Try again in N minutes.", N =
    minutes until the oldest of the 60 leaves the window, rounded up;
  - the same person's 4th submission within the hour → 429, while their first 3 were sent;
  - a request to the website not from Cloudflare that carries a forged `CF-Connecting-IP` → the
    header is ignored (the socket IP counts);
  - the ERP's own backstop (twice the per-IP setting — 120/hour per `X-Applicant-Ip` — and 600/hour
    total) is never hit in this case, and the IP is never stored.
- **From** spec:327-328, spec:440-441, spec:462, §12:60-63

## E. Pipeline

### 17. `every_allowed_move_and_one_step_back`
- **Given** APP-0010 is New on "Maths teacher" (job Closed — closing doesn't limit the pipeline).
- **When** Mona moves it New → Shortlisted → New → Shortlisted → Interview (date 20 Mar 2027 10:00,
  place "Room 12") → Shortlisted → Interview → Offer → Interview → Offer → Hired → Offer → Hired; and
  tries New → Interview on APP-0011 and Hired → Interview on APP-0010.
- **Then**
  - every listed move succeeds with one `recruitment.application.move` entry each (stage before →
    after; the interview date and place as "set");
  - decided at is set when it reaches Hired, cleared by Hired → Offer, and set again by the last
    Hired (decided — G-8: leaving a final stage clears it);
  - New → Interview and Hired → Interview → 409 `APPLICATION_MOVE_NOT_ALLOWED`, nothing written.
- **From** spec:165-182, spec:586, §12:67-71

### 18. `reject_needs_reason_and_reopen_returns_to_left_stage`
- **Given** APP-0012 is in Interview on 22 Mar 2027.
- **When** Karim rejects it with no reason; then with "other" and no note; then with "didn't attend
  the interview" and a note; then, on 25 Mar, reopens it. Separately, APP-0013 (Withdrawn from Offer) is reopened after its job was
  archived.
- **Then**
  - no reason → 400, still Interview;
  - "other" with no note → 400 `VALIDATION_FAILED` on the note, still Interview (decided — G-7);
  - with a reason → Rejected, decided at 22 Mar; entry `recruitment.application.reject` with the
    reason category and the note as "added";
  - the reopen → back to **Interview** (the stage it left), entry `recruitment.application.reopen`,
    decided at cleared and its retention clock stopped; a later rejection starts the clock from that
    rejection's date (decided — G-8);
  - APP-0013's reopen → refused (archived job, read-only).
  - The applicant never sees the reason.
- **From** spec:145, spec:172-174, spec:182, spec:293-294, spec:587, §12:70-73

### 19. `bulk_reject_200_all_or_nothing`
- **Given** "Maths teacher" has 230 New applications; Hana loads the list at 09:00 on 5 Apr 2027,
  ticks "Select all 230 matching" and picks reason "position filled".
- **When** she presses Reject selected; then narrows the list (applied before 4 Apr: 200 match),
  selects all 200; at 09:00:30 Mona shortlists APP-0123 (one of the 200) from its own page and Karim
  rejects APP-0124 (another of the 200). Then Hana presses Reject selected. Then Hana unticks
  APP-0123 and retries with 199, and her browser sends that request twice (a retry after a
  timeout).
- **Then**
  - the 230 → refused before anything is rejected: 400 `SELECTION_TOO_LARGE`, "You selected 230.
    Narrow the selection to 200 or fewer" (decided — G-5);
  - the 200 → 409 `APPLICATIONS_NOT_REJECTABLE` with `data` = [APP-0123]; **none** of the 200
    rejected and no entry written (APP-0124, already Rejected, isn't a reason to refuse);
  - the retry with 199 → 198 Rejected with the same reason, decided at 5 Apr, 198
    `recruitment.application.reject` entries; APP-0124 (rejected by Karim) skipped as a no-op;
  - the duplicate send of that request → every row already Rejected → all skipped, 200, no entry
    (decided — G-5: like a single second click);
  - had Hana's own application been in the selection → 409 `OWN_APPLICATION`, none rejected
    (decided — G-5);
  - each one's New notification item resolves.
  - The other 30 rows stay New until a second selection of 200 or fewer (decided — G-5).
- **From** spec:201-207, spec:248, spec:587, spec:628, §12:74-75

### 20. `second_click_noop_and_someone_else_moved_it_first`
- **Given** APP-0020 is Shortlisted; Mona's and Karim's screens both show Shortlisted.
- **When**
  - Mona double-clicks "Move to interview" (two requests, `fromStage: SHORTLISTED`);
  - then Karim (screen still Shortlisted) presses Reject;
  - then Karim presses "Move to interview".
- **Then**
  - Mona's first → Interview, one entry; her second → 200, nothing written, no entry;
  - Karim's Reject → 409 `APPLICATION_STAGE_CHANGED`, "Mona moved this to Interview. Reload to see
    it.", nothing written;
  - Karim's move → 200 no-op (already at the target).
  - Mark hired pressed twice → one move. Create employee record saved twice → the second 409
    `APPLICATION_ALREADY_LINKED` with the link.
- **From** spec:186-199, spec:630-631, §12:80-81

### 21. `nobody_acts_on_their_own_application`
- **Given** HR officer Karim's account is linked to employee EMP-0031 (email
  `karim@school.example`, phone 01112223334). On 1 Apr 2027 an application APP-0030 to
  "Vice principal" arrives with that phone and another email.
- **When** Karim looks at the "Vice principal" applications and his bell, opens APP-0030's address
  and its CV's address, tries (by forced calls) to shortlist APP-0030, rate it 5 and add a note;
  Hana shortlists it.
- **Then**
  - APP-0030 is absent from Karim's lists, counts and searches; its address and its CV → "We
    couldn't find that page" (404), no `cv_open` entry (decided — G-6);
  - Karim gets no "new application" notification for it, while Hana and Mona do (decided — G-6);
  - each of Karim's three write attempts → 409 `OWN_APPLICATION`, nothing written;
  - Hana's shortlist succeeds.
  - Matched by the linked employee's phone; an HR user with no linked employee would never be
    matched (GUESS, decided — G-3).
- **From** spec:70-71, spec:643-644, §12:84

## F. Notes and ratings

### 22. `notes_append_only_and_ratings_per_person`
- **Given** APP-0010 (Primary job).
- **When**
  - Dr. Adel adds a note;
  - he tries to edit and delete it;
  - Laila rates 4 and Dr. Adel rates 2;
  - Laila changes hers to 5, then clears it.
- **Then**
  - the note is saved with author and time; there is no edit or delete action (a forced call is
    refused);
  - the average reads 3.0 with each person's stars, then 3.5, then 2.0 (Dr. Adel's alone);
  - entries: `recruitment.application.note_add` without the note's text, and
    `recruitment.application.rate` (that person's stars before → after);
  - Laila never sets Dr. Adel's rating.
- **From** spec:151-156, spec:176-177, spec:588, §12:76-78

## G. Permissions and scope

### 23. `stage_head_sees_only_own_stage`
- **Given** Laila (head of Primary) and these jobs, each with applications: "Maths teacher"
  (Primary), "KG assistant" (KG), "Accountant" (no stage).
- **When** Laila opens Recruitment, searches all applications, opens a KG application by its
  address, and opens an Accountant application by its address. Then Hana changes "KG assistant"'s
  stage to Primary.
- **Then**
  - Laila sees only "Maths teacher" and its applications in every list, count and search;
  - the KG application and the no-stage application → "We couldn't find that page" (404);
  - she has no move, reject or hire buttons (no `…manage`);
  - after the stage change she sees "KG assistant" and its applications, and Sami loses them.
  - A stage head with no linked employee record sees no jobs.
  - Had Laila's employee record listed KG under "also teaches in", she would see KG's jobs and
    applications too (decided — G-21).
- **From** spec:51-63, spec:554, spec:627-631, §2:99-115

### 24. `cv_opening_needs_view_permission_and_is_audited`
- **Given** APP-0010 (Primary, PDF CV) and APP-0014 (Primary, .docx CV); APP-0009 was purged on
  5 Aug 2027.
- **When** Mona opens both CVs; Sami (KG) requests APP-0010's CV file address directly; Admin asks
  for APP-0009's CV; the website's internal API is searched for any CV route.
- **Then**
  - Mona: the PDF opens in a new tab (sandboxed, `nosniff`), the .docx downloads
    (`Content-Disposition: attachment`); one `recruitment.application.cv_open` entry for each
    opening;
  - Sami → 404, no entry;
  - APP-0009's CV → 404 for everyone, Admin included;
  - no internal or public route returns a CV.
- **From** spec:59, spec:313-321, spec:590, §12:127-129

### 25. `principal_without_recruitment_permissions_sees_nothing`
- **Given** the Admin removed every `recruitment.*` key from the Principal role on 1 Mar 2027.
- **When** Dr. Adel signs in, looks at the menu and the notifications, and types a job's and an
  application's addresses.
- **Then**
  - no Recruitment item in the menu, no Settings → Recruitment;
  - no recruitment notifications;
  - the addresses → "We couldn't find that page" (the screens' existing rule, `requireScreen`);
    a direct API call → 403 from the permission guard (decided — G-19: the existing convention);
  - their recruitment entries are left out of Activity (they can't see those records).
- **From** spec:57-64, spec:554, §2:113-115, §9:68-71

## H. Hired → employee

### 26. `create_employee_prefilled_linked_and_future_start_refused`
- **Given**
  - APP-0040, "منى أحمد", phone 01005556667, email `mona.a@mail.com`, national ID 29001011234567;
  - she was marked Hired on 10 Feb 2027 for "Maths teacher" (stage Primary, department Maths, job
    title Teacher, part-time 4 days) and starts on 1 Mar 2027.
- **When**
  - on 10 Feb Mona opens **Create employee record** (always shown for a hired application —
    decided — G-2) and saves with hire date 1 Mar 2027;
  - on 1 Mar 2027 she saves again with hire date 1 Mar, gender, date of birth and salary filled;
  - then she presses Save a second time;
  - then she tries Back to offer.
- **Then**
  - the form is pre-filled: Arabic name "منى أحمد" (English name empty for HR to type), phone,
    email, national ID, main stage Primary, department Maths, job title Teacher, work system
    part-time 4;
  - the 10 Feb save → refused by §3 (hire date not in the future); the application stays unlinked
    and reads "Hired — employee record not created yet";
  - the 1 Mar save → the employee EMP-0123 and the link in one transaction, entries
    `hr.employee.create` and `recruitment.application.employee_link`; the application shows
    "Employee record: EMP-0123 · منى أحمد" as a link for those who may open the employee;
  - the second save → 409 `APPLICATION_ALREADY_LINKED`, still one employee;
  - Back to offer → 409 `APPLICATION_HAS_EMPLOYEE`.
- **From** spec:221-241, spec:557-561, spec:633-634, §3:47-57, §12:88-97

### 27. `create_employee_needs_both_permissions`
- **Given** a custom role "Recruiter" holds `recruitment.applications.view` and
  `recruitment.applications.manage` (all) but not `hr.employees.create`. APP-0041 is Hired. Another
  employee already has national ID 29001011234567.
- **When**
  - the Recruiter opens APP-0041, and forces the create call;
  - Hana creates the employee from an application carrying that duplicate national ID.
- **Then**
  - the Recruiter sees no **Create employee record** button, and the forced call → 403;
  - Hana gets the employee form's usual national-ID refusal; no employee, the application stays
    unlinked, no `employee_link` entry.
- **From** spec:65-66, spec:223-225, spec:231-233, spec:635, §12:111-112, §3:49

## I. Notifications

### 28. `new_application_notifications_grouped_per_job_per_day_without_names`
- **Given** on 8 Mar 2027, 3 applications arrive for "Maths teacher" (09:00, 11:00, 15:00) and 1
  for "Accountant"; a duplicate arrives at 16:00.
- **When** the bells are checked at 16:30; Mona shortlists one at 17:00; a new application arrives
  at 08:00 on 9 Mar.
- **Then**
  - Hana, Mona and Karim (manage, all) each have "3 new applications for Maths teacher" and "New
    application for Accountant";
  - Laila and Dr. Adel get none (no `…manage`);
  - the duplicate adds nothing;
  - push alerts carry the job title and count only, never a name, phone or email;
  - after the shortlist, the group reads "2 new applications…" with the item marked "Shortlisted
    by Mona";
  - the 9 Mar application starts a new group;
  - had Hana read the "Maths teacher" group at 12:00 on 8 Mar, the 15:00 application would start a
    new notification for her ("New application for Maths teacher"), while Mona's unread group grows
    to 3 — §11's rule (decided — G-4);
  - Hana turning the kind off (category reminder) stops her new ones.
- **From** spec:244-256, §11:59, §11:118-123, §11:159-169, §12:136-139

## J. Retention

### 29. `rejected_and_withdrawn_deleted_after_6_months_at_0315`
- **Given** retention is 6 months:
  - APP-0042 was rejected ("not a fit", note "weak classroom demo") on 5 Feb 2027;
  - APP-0043 was withdrawn on 6 Feb 2027;
  - APP-0050 was rejected on 31 Aug 2027.
- **When** `recruitment.applications.purge` runs at 03:15 on 5 Aug 2027, at 03:15 on 6 Aug 2027,
  and at 03:15 on 29 Feb 2028.
- **Then**
  - 5 Aug: APP-0042 is purged in its own transaction:
    - CV file deleted after the commit; answers, notes and ratings deleted;
    - name, phone, email, national ID, note and rejection note cleared; deleted at = 5 Aug 2027;
    - nothing to resolve: its "new application" item was resolved when it left New (decided — G-15);
    - one entry `recruitment.application.purge` (actor System, record = APP-0042, the rule).
  - What remains: reference, job, the stage it reached, "rejected — not a fit", applied, decided
    and deleted dates, language, applied-again count. It still counts in the job's figures, and the
    screen reads "APP-0042 — deleted under the retention rule on 5 Aug 2027" with no actions. Its
    History tab still lists its moves. Activity finds it by reference only.
  - APP-0043 is untouched on 5 Aug and purged on 6 Aug.
  - APP-0050 is deleted by the 03:15 run on 29 Feb 2028 (6 months from 31 Aug, leap year — decided —
    G-14).
  - A CV that fails to delete → the record is still cleared, `cv_pending_delete` marked, retried
    the next night, the failure reported.
- **From** spec:287-306, spec:575-576, spec:591, spec:594-596, spec:636-637, spec:641-642,
  §12:120-124

### 30. `hired_and_in_progress_never_deleted`
- **Given** on 1 Sep 2027:
  - APP-0040 Hired on 10 Feb 2027 (employee linked);
  - APP-0044 Hired on 15 Jan 2027 with no employee record;
  - APP-0045 New since 2 Jan 2027 on a job closed on 31 Jan 2027;
  - APP-0046 was rejected on 1 Feb 2027, reopened on 20 Jul 2027, and is now in Shortlisted.
- **When** the purge runs on 1 Sep 2027.
- **Then**
  - none of the four is deleted. APP-0046's decided at was cleared by its reopen; it starts a new
    6-month clock only when it is next rejected or withdrawn, from that date (decided — G-8).
- **From** spec:242, spec:293-296, spec:638-639, §12:123

### 31. `retention_setting_changed_from_6_to_12_months`
- **Given** APP-0060 was rejected on 10 Feb 2027 (due 10 Aug under 6 months).
- **When**
  - Hana changes `recruitment.retention.months` from 6 to 12 on 9 Aug 2027 at 14:00;
  - the purge runs on 10 Aug 2027 and on 10 Feb 2028;
  - she tries 0 and 37.
- **Then**
  - the change → entry `recruitment.settings.update` (6 → 12); the privacy notice's version goes up
    (decided — G-13), and the website's notice reads "12 months" within a minute
    (`{retentionMonths}`); a form open at 14:00 with the old version → 400 `PRIVACY_NOTICE_CHANGED`,
    consent asked again;
  - APP-0060 is **not** purged on 10 Aug 2027 and **is** purged on 10 Feb 2028;
  - 0 and 37 → refused (whole months 1–36).
- **From** spec:278, spec:289-290, spec:592, spec:602, spec:640-641, §12:151-153

## K. The service key

### 32. `service_key_missing_wrong_or_misplaced_is_refused`
- **Given** the API runs with `WEBSITE_SERVICE_KEY` = K1 (48 random bytes).
- **When** these calls are made:
  - (a) `GET /internal/website/v1/jobs` with no `Authorization`;
  - (b) the same with `Service wrong-key`;
  - (c) the same with `Service K1` but from a signed-in ERP user's browser carrying only their
    cookie;
  - (d) `GET /hr/employees` with `Authorization: Service K1`;
  - (e) `GET /internal/website/v1/jobs` from the internet through Cloudflare/Traefik;
  - (f) a call from inside the Docker network with K1 but carrying `CF-Connecting-IP`;
  - (g) a call from inside with K1, from a private address;
  - (h) the API restarted with `WEBSITE_SERVICE_KEY` unset, and with a 16-byte key.
- **Then**
  - (a), (b), (c — a cookie alone), (d), (f) → 401 `SERVICE_KEY_INVALID` (one body for every
    cause), logged with the cause and never the key; on the website, a 401 shows "We couldn't send
    your application right now" and is reported;
  - (e) → the proxy's 404, never reaching the API;
  - (g) → 200 `JobsPage`;
  - (h) unset → every `/internal/*` route answers 404; a 16-byte key → the API refuses to start
    (env validation).
- **From** spec:339-358, spec:463, spec:645-650

### 33. `service_key_rotation_without_downtime`
- **Given** the website sends K1 and the API accepts K1. The website submits one application per
  minute throughout.
- **When**
  1. on 15 Jan 2027 the API gets `WEBSITE_SERVICE_KEY_NEXT` = K2 and redeploys;
  2. the website's `ERP_SERVICE_KEY` becomes K2 and it redeploys;
  3. the API's `WEBSITE_SERVICE_KEY` becomes K2, `…_NEXT` is cleared, and the API redeploys.
- **Then**
  - after step 1, both K1 and K2 → 200;
  - after step 2, the website sends K2 → 200;
  - after step 3, K2 → 200 and K1 → 401;
  - no submission fails because of the key (any failure during a redeploy is the ordinary
    "couldn't send" retry), and no ERP user is signed out.
- **From** spec:343-348, spec:361-366, spec:646

### 34. `website_writes_audited_as_website_actor_reads_not`
- **Given** the website calls `GET /school`, `GET /jobs`, `GET /jobs/:publicId`, then submits a new
  application and a duplicate, with `X-Applicant-Ip: 41.x.x.x`.
- **When** Hana opens Activity.
- **Then**
  - exactly two new entries: `recruitment.application.submit` and
    `recruitment.application.applied_again`;
  - actor kind `service`, name `website`, shown as "Careers website" / "موقع الوظائف";
  - no IP, no device, no name, phone or email in either;
  - the three reads made no entry (they are in the request log only).
- **From** spec:367-372, spec:584-585, §9:66-67, §12:143-147

## L. Time walk

### 35. `job_and_application_whole_life_time_walk`
One job and one application. "Today" moves; each step checks the state at that moment.

| Today (Cairo) | Action / event | Expected |
|---|---|---|
| 1 Mar 2027 | Mona creates "Maths teacher" (Primary, 1 opening, deadline 31 Mar 2027, one required yes/no question) | Draft; website 404; `job.create` |
| 2 Mar 2027 09:00 | Mona publishes | Open; listed on the website within 60 s; `job.publish` |
| 10 Mar 2027 11:00 | Applicant Nour applies (PDF CV, consent v3) | APP-0042 in New; `application.submit` (actor website); "New application for Maths teacher" to Hana, Mona, Karim; questions now locked |
| 15 Mar 2027 | Mona shortlists | Shortlisted; the notification item reads "Shortlisted by Mona"; `application.move` |
| 20 Mar 2027 | Nour submits again with the same email | Same confirmation; APP-0042 applied again = 1; `applied_again`; no new notification |
| 22 Mar 2027 | Karim moves to Interview (25 Mar 10:00, "Room 12"); Laila rates 4; Dr. Adel adds a note; Hana opens the CV | Interview; rating avg 4; note saved; `cv_open` entry |
| 31 Mar 2027 23:59 | Another applicant submits | Accepted (last day) |
| 1 Apr 2027 00:01 | Another applicant submits | 409 `JOB_CLOSED`; gone from the list |
| 1 Apr 2027 00:05 | `close_due` runs | Closed at the deadline, closed at = 31 Mar 2027 23:59:59.999; `job.close` (System); closed-at-deadline notice ("— 3 applications still in progress") to jobs.manage holders |
| 5 Apr 2027 | Mona makes an offer | Offer (pipeline continues on a Closed job) |
| 12 Apr 2027 | Mona rejects: "declined by us after offer" | Rejected; decided at 12 Apr; retention clock starts (due 12 Oct 2027) |
| 20 Apr 2027 | Hana tries to archive while the job still has 2 New; then rejects the remaining 2 and archives | First 409 `JOB_HAS_OPEN_APPLICATIONS` (2); then Archived; website 404 |
| 21 Apr 2027 | Mona tries to reopen APP-0042 | Refused: archived job |
| 25 Apr 2027 | Hana copies the job | A new Draft with the same texts and question, no deadline, no applications |
| 11 Oct 2027 | Hana views APP-0042 | Still full (name, CV, notes) |
| 12 Oct 2027 03:15 | Purge runs | APP-0042 cleared; CV gone; "deleted under the retention rule on 12 Oct 2027"; `application.purge` (System) |
| 13 Oct 2027 | Hana searches Activity for "Nour" and "APP-0042" | "Nour" finds nothing; "APP-0042" finds its whole history, no personal data |
| 15 Nov 2027 | Nour applies to the **copied** job (now Open) with the same email | A new application (different job; the old one is deleted anyway) |

- **From** spec:106-125, spec:163-219, spec:244-256, spec:287-306, spec:563-576, spec:594-596

---

## Spec gaps — what the docs don't answer or contradict

All 23 decided by the lead on 2026-12-03; each ends with its decision, and the spec and the
business sections follow it.

- **G-1. An archived job vs a hired application with no employee record.**
  - Spec:618 lets a job be archived while an application is "hired without an employee record".
  - Spec:123 and spec:182 make an archived job's applications **read-only**.
  - So either **Create employee record** is blocked for ever (the person may start weeks later,
    spec:234-236), or it is an exception to "read-only". Not stated.
  - Same clash for notes and ratings: "open in every stage until deletion" (spec:176-177) vs
    read-only (spec:182).
  - **Decided (lead, 2026-12-03):** Archiving is refused while any hired application has no employee record (409 `JOB_HAS_HIRES_WITHOUT_EMPLOYEE`, reason shown); an archived job is fully read-only.
- **G-2. "The button waits until then" has no date to wait for.**
  - The application holds no start date (the entity table, spec:131-149).
  - So the button can't "wait until" 1 Mar (spec:235). In practice §3's hire-date rule refuses a
    future date when saving.
  - Which is meant: the button always shows and the save refuses, or a start date is recorded at
    Hired?
  - **Decided (lead, 2026-12-03):** No waiting: the button is always there for a hired application; the employee form's own hire-date rule applies when HR saves.
- **G-3. Job title: optional on the job, required on the employee.**
  - The job title is optional on the job (spec:86) but required on the employee (§3:53).
  - Presumably HR picks one in the form; not said.
  - The employee's email is optional (§3:51), so own-application matching through the employee's
    email (spec:70) often has only the phone.
  - **Decided (lead, 2026-12-03):** The job title is pre-filled when the job has one, else HR picks it in the employee form (required there). Own-application matching uses the linked employee's email or phone; no linked employee → no match (GUESS, accepted).
- **G-4. Notification grouping.**
  - The recruitment notice groups "one per job per school day" (spec:248).
  - §11:122-123 says "once read, the next one starts a new notification".
  - Which wins when HR reads the group at noon and another application arrives at 15:00 the same
    day?
  - **Decided (lead, 2026-12-03):** Follow §11: once a group is read, the next application starts a new notification.
- **G-5. Bulk reject edges.**
  - "Select all N matching, up to 200" (spec:203): what happens when 230 match — refused, capped, or
    the first 200 by which order?
  - Consistency: a single move clicked twice is a 200 no-op (spec:191), but a bulk reject sent twice
    (double click, or retry after a timeout) hits "already Rejected" → 409 for every row
    (spec:205-206).
  - Does a selection that includes the actor's **own** application refuse all with
    `OWN_APPLICATION`?
  - **Decided (lead, 2026-12-03):** > 200 selected → refused, "narrow the selection" (400 `SELECTION_TOO_LARGE`); a repeated send skips already Rejected rows as no-ops; one's own application in the selection refuses the whole action (409 `OWN_APPLICATION`).
- **G-6. Own application.**
  - The rule forbids move, rate, note (spec:70-71). It doesn't say whether the person may **view**
    it or **open the CV**, or whether they receive the "new application" notification for it — the
    spec says "the actor is the website, so nobody is excluded" (spec:255).
  - Matching uses only the linked employee's email/phone. A user with no employee record, or one
    applying with another email and phone, is never matched.
  - **Decided (lead, 2026-12-03):** The person can't open their own application or its CV (404) and isn't notified about it.
- **G-7. Rejection reason "other".** Is the note then required? Not said (spec:145).
  - **Decided (lead, 2026-12-03):** Yes: "other" requires a note.
- **G-8. Reopen details.**
  - Does reopening clear **decided at**? Spec:148 defines it as "when it reached Hired, Rejected or
    Withdrawn" but doesn't say what happens on reopen.
  - Does an "applied again" on a rejected application restart its retention clock? Not said; as
    written it doesn't (spec:213).
  - **Decided (lead, 2026-12-03):** Reopening clears decided at; the retention clock counts from the latest rejection or withdrawal; "applied again" doesn't restart it.
- **G-9. Order of checks on a submission.**
  - A duplicate (by email/phone) sent to a job that has since **closed**: 409 `JOB_NOT_ACCEPTING`
    or the duplicate's 201?
  - A duplicate with an invalid CV: 400 or 201?
  - The ordering decides what a stranger can learn (spec:215-217).
  - **Decided (lead, 2026-12-03):** Order: abuse checks → job open (else 409 `JOB_CLOSED`) → fields and CV (else 400) → duplicate detection. A duplicate gets exactly the same 201 as a new application.
- **G-10. Phone matching.** "Stored as typed and as digits for matching" (spec:136). Is
  `+20 100 123 4567` the same as `01001234567`? The country-code normalisation isn't defined.
  - **Decided (lead, 2026-12-03):** Egyptian numbers are normalised to `+20` form before matching (`0100…` = `+20100…`).
- **G-11. The closed job's 30 days** (spec:434-435).
  - Is it counted from closed at, in school days or as 30×24 h?
  - What happens after a reopen?
  - `GET /jobs/:publicId` reports `status: 'CLOSED'` after the deadline but before `close_due`,
    while `closedAt` is still null (spec:424, spec:429). Should `closedAt` be the deadline's end?
  - **Decided (lead, 2026-12-03):** Shown for 30 calendar days (Cairo) from `closedAt`; a reopen removes it; a deadline-closed job's `closedAt` is the end of its deadline day, set by the 00:05 job and already reported before it (no null window).
- **G-12. Boundaries not pinned.**
  - "Under 3 seconds" — is exactly 3.0 s allowed?
  - "Older than 2 hours" — is exactly 2 h allowed?
  - Rate-limit windows — sliding or fixed, and how is "N minutes" computed? (spec:327, spec:330)
  - **5 MB** — 5,000,000 or 5,242,880 bytes (spec:139, spec:332)?
  - **Decided (lead, 2026-12-03):** < 3,000 ms is a bot; > 7,200 s is expired; sliding windows; 5 MB = 5 × 1024 × 1024 bytes.
- **G-13. Retention change vs the privacy notice version.**
  - The notice text includes `{retentionMonths}` (spec:278), so changing the months changes what
    applicants read.
  - Does it make a new notice **version**? If yes, every open form gets `PRIVACY_NOTICE_CHANGED`.
    If no, the consent record (version N) no longer identifies the text that was shown.
  - **Decided (lead, 2026-12-03):** Yes: changing the retention months makes a new notice version, so open forms re-ask consent (accepted, rare).
- **G-14. "The night of" a due date.**
  - Edge 16 says "deleted on the night of 29 Feb 2028" (spec:636).
  - The job runs at 03:15 and deletes when "decision + N months is today or earlier" (spec:291), so
    it is 03:15 **on** 29 Feb (early morning).
  - "The night of" reads like the evening. Clarify.
  - **Decided (lead, 2026-12-03):** Wording fixed: "deleted by the 03:15 run on 29 Feb 2028".
- **G-15. The New notification's "or is deleted" can't happen.**
  - The received notification goes away when the application leaves New "or is deleted" (spec:248).
  - Edge 27 says purge resolves it and "the group's count drops" (spec:656).
  - But only Rejected/Withdrawn applications are deleted, and those already left New, so the item
    was already resolved. Dead wording, or is something else meant?
  - **Decided (lead, 2026-12-03):** "Or is deleted" removed from the New notification's ending.
- **G-16. "4 new applications to review"** in the closed-at-deadline notice (spec:249): does it
  count New only, or every application in progress? §12:138 says "how many still wait".
  - **Decided (lead, 2026-12-03):** It counts everything still in progress (new through offer).
- **G-17. Copy.**
  - The status section offers **Copy as new draft** for Archived jobs only (spec:122), but the
    permission covers "copy" generally (spec:58). Can an Open/Closed job be copied?
  - Is the deadline copied (it would likely be past)? Are openings, stage and job title copied?
  - **Decided (lead, 2026-12-03):** Any job can be copied, whatever its status; the copy is a draft with everything except the deadline (cleared) and the applications (never copied).
- **G-18. Docs not updated for the new actor and the new audited read.**
  - §9:24-26 says every entry keeps the IP and device; the website actor's entries keep neither
    (spec:369-370).
  - §9:66-67 says reads aren't recorded "except a contract document"; CV openings are now recorded
    too (spec:317).
  - §2:6-7 says every action needs a signed-in user and the only public things are the sign-in
    page; the careers website now writes through the service key.
  - §11's table (§11:81-95) doesn't list the two new kinds.
  - **Decided (lead, 2026-12-03):** §9, §2 and §11 updated (Planned lines), each with a recent-changes note.
- **G-19. 403 or 404 without permission.**
  - Spec:519 says a forced call without `jobs.manage` → 403; spec:554 says "no scope" → 404.
  - What does a user with **no** recruitment permission at all get on a direct address — 403 or
    "We couldn't find that page"?
  - **Decided (lead, 2026-12-03):** The existing convention: "We couldn't find that page" on screens (`requireScreen`); 403 from the API's permission guard; 404 for a record outside one's scope.
- **G-20. A job's stage removed or hidden.** Departments have a rule for hidden ones (spec:84);
  stages don't. A job whose stage is later hidden or deleted has no stated behaviour.
  - **Decided (lead, 2026-12-03):** The job keeps a stage hidden later; new jobs can't pick it; a stage in use can't be deleted (the department rule).
- **G-21. "Own stage" with several stages.** §2:100-103 ties a stage head to their main **and**
  other stages. The spec says only "the jobs of the user's stages" (spec:52). Presumably all of
  them; confirm.
  - **Decided (lead, 2026-12-03):** Yes: "own stage" includes the stage head's other stages ("also teaches in").
- **G-22. Open-day Wi-Fi.**
  - 20 submissions per hour per IP (spec:327) is called "generous enough" (§12:61-62), yet an open
    day with more than 20 applicants an hour on one Wi-Fi refuses the 21st.
  - Owner/HR should confirm the expected numbers, or a per-event raise.
  - **Decided (lead, 2026-12-03):** 60 per hour per IP and 3 per IP + email, both settings in Settings → Recruitment with those defaults.
- **G-23. "Delete now" details.**
  - "Delete now" needs `recruitment.settings.edit` + `…applications.manage` (spec:307-309) — in the
    starting roles only the HR manager (and the System admin).
  - Is the reason free text or a list? Is it shown on the deleted line?
  - **Decided (lead, 2026-12-03):** The reason is picked from a list — applicant's request, entered by mistake, other (note required) — and is shown on the deleted line.
