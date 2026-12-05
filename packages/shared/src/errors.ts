/**
 * Stable error codes carried in the envelope's `error` field. The client keys UI off these;
 * the translated `message` comes from `errors.<CODE>` in the locale files.
 */
export const ErrorCode = {
  // generic
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNIQUE_VIOLATION: 'UNIQUE_VIOLATION',
  FOREIGN_KEY_VIOLATION: 'FOREIGN_KEY_VIOLATION',
  RELATION_VIOLATION: 'RELATION_VIOLATION',
  PRISMA_VALIDATION: 'PRISMA_VALIDATION',
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // auth
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INVALID_REFRESH_TOKEN: 'INVALID_REFRESH_TOKEN',
  /**
   * Sign-in is locked after too many wrong passwords (429). The message has plural forms: the
   * minutes left are its `count`, and the envelope carries them as `retryAfterMinutes`.
   */
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
  /**
   * Too many requests in a short time (429, the rate limits — `docs/ARCHITECTURE.md` → Security).
   * Plural forms: the seconds until the next request is allowed are its `count`.
   */
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',

  // users and roles (P2)
  /** Would leave the school without an active System admin (R8, edge case 5). */
  LAST_SYSTEM_ADMIN: 'LAST_SYSTEM_ADMIN',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  WRONG_PASSWORD: 'WRONG_PASSWORD',
  UNKNOWN_ROLE: 'UNKNOWN_ROLE',
  UNKNOWN_EMPLOYEE: 'UNKNOWN_EMPLOYEE',
  EMPLOYEE_ALREADY_LINKED: 'EMPLOYEE_ALREADY_LINKED',
  /** The System admin role can't be deleted (owner 2026-11-19); every other role can, once unused. */
  SYSTEM_ADMIN_UNDELETABLE: 'SYSTEM_ADMIN_UNDELETABLE',
  ROLE_IN_USE: 'ROLE_IN_USE',
  SYSTEM_ADMIN_FIXED: 'SYSTEM_ADMIN_FIXED',
  DUPLICATE_PERMISSION: 'DUPLICATE_PERMISSION',
  /** A scope other than `all` on a permission that is about the whole school (P3). */
  INVALID_SCOPE: 'INVALID_SCOPE',
  /** Signed in with a temporary password: only `/auth/me`, sign-out and a new password (P3). */
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  /** The new password is the one already in use (the temporary one, after a reset). */
  SAME_PASSWORD: 'SAME_PASSWORD',
  /**
   * Access ceiling (security review H1/H2, owner 2026-11-23): only a System admin gives or takes
   * away the System admin role, or edits, resets, deactivates or reactivates a user who holds it.
   */
  SYSTEM_ADMIN_ONLY: 'SYSTEM_ADMIN_ONLY',
  /**
   * A grant given (a role to a user, or a permission into a role) that the actor doesn't hold, or
   * holds narrower (`grantCovers` in core/permissions).
   */
  GRANT_EXCEEDS_OWN: 'GRANT_EXCEEDS_OWN',
  /** Nobody changes their own roles or their own employee record. */
  OWN_ACCESS_CHANGE: 'OWN_ACCESS_CHANGE',
  /** A non-System-admin can't edit or delete a role they hold themselves. */
  ROLE_HELD_BY_YOU: 'ROLE_HELD_BY_YOU',
  /** Only a System admin edits or deletes a role a System admin user holds. */
  ROLE_HELD_BY_SYSTEM_ADMIN: 'ROLE_HELD_BY_SYSTEM_ADMIN',
  /**
   * Only a System admin sets or changes who an account is in HR (its employee record): a stage,
   * team or self scope is anchored to it, so a link is access (security review H-1, 2026-11-23).
   */
  EMPLOYEE_LINK_ADMIN_ONLY: 'EMPLOYEE_LINK_ADMIN_ONLY',
  /**
   * Only a System admin gives a temporary password to, changes the email of, or unlocks an account
   * linked to an employee record (security review M1): taking it over would reach what it reaches.
   */
  LINKED_ACCOUNT_ADMIN_ONLY: 'LINKED_ACCOUNT_ADMIN_ONLY',
  /**
   * A role acting on pay or penalties (`PAY_AND_PENALTY_KEYS`) given to an account with no employee
   * record, by someone who isn't a System admin (M2): "your own" can't be told apart without it.
   */
  UNLINKED_PAY_ROLE: 'UNLINKED_PAY_ROLE',
  /**
   * A role edit would make it act on pay or penalties while someone holding it (active or not) has no
   * employee record (fourth review H1, fifth review Low 2). A System admin links them first.
   */
  ROLE_HAS_UNLINKED_HOLDER: 'ROLE_HAS_UNLINKED_HOLDER',

  // settings and files
  INVALID_WORK_HOURS: 'INVALID_WORK_HOURS',
  /** §7: the merged tax rule breaks a rule `taxRuleIssues` checks (e.g. bracket % + fund ≥ 100). */
  INVALID_TAX_RULE: 'INVALID_TAX_RULE',
  /** §11 (N3): the second contract reminder isn't fewer days before the end than the first. */
  INVALID_REMINDER_DAYS: 'INVALID_REMINDER_DAYS',
  INVALID_FILE_TYPE: 'INVALID_FILE_TYPE',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',

  // lists
  LIST_ITEM_HIDDEN: 'LIST_ITEM_HIDDEN',

  // employees
  EMPLOYEE_INACTIVE: 'EMPLOYEE_INACTIVE',
  /** A deactivation's last working day must be on or before today and on or after the hire date (§3). */
  LAST_WORKING_DAY_INVALID: 'LAST_WORKING_DAY_INVALID',
  /** §3 (owner 2026-11-30): a Bank-paid employee needs an account number or an IBAN on file. */
  BANK_DETAILS_REQUIRED: 'BANK_DETAILS_REQUIRED',
  DUPLICATE_NATIONAL_ID: 'DUPLICATE_NATIONAL_ID',
  DUPLICATE_FINGERPRINT_ID: 'DUPLICATE_FINGERPRINT_ID',
  DUPLICATE_INSURANCE_NUMBER: 'DUPLICATE_INSURANCE_NUMBER',
  INVALID_MANAGER: 'INVALID_MANAGER',
  /** §3 (owner 2026-11-21): an "also teaches in" stage is the main stage, repeated, or hidden. */
  INVALID_OTHER_STAGES: 'INVALID_OTHER_STAGES',
  MANAGER_LOOP: 'MANAGER_LOOP',
  MANAGER_NOT_MANAGING: 'MANAGER_NOT_MANAGING',
  /** §3 (N0): the probation end is before the hire date. */
  PROBATION_BEFORE_HIRE: 'PROBATION_BEFORE_HIRE',

  // penalties
  VIOLATION_RETIRED: 'VIOLATION_RETIRED',
  INVALID_LEVELS: 'INVALID_LEVELS',
  /** Penalty actions (spec 2026-11-25): a name another action has (either language, hidden ones too). */
  PENALTY_ACTION_NAME_TAKEN: 'PENALTY_ACTION_NAME_TAKEN',
  /** A PATCH that sends `effect` or `percentBase`: fixed once the action is added. */
  PENALTY_ACTION_EFFECT_LOCKED: 'PENALTY_ACTION_EFFECT_LOCKED',
  /** A level picks a hidden action it didn't already have. */
  PENALTY_ACTION_HIDDEN: 'PENALTY_ACTION_HIDDEN',
  /** A level names an action that doesn't exist. */
  PENALTY_ACTION_NOT_FOUND: 'PENALTY_ACTION_NOT_FOUND',
  PENALTY_NOT_PENDING: 'PENALTY_NOT_PENDING',
  PENALTY_CANCELLED: 'PENALTY_CANCELLED',
  /**
   * §4 two steps (owner 2026-11-21): the penalty isn't at the step this action is for (another
   * reviewer or approver acted first, or it was cancelled). `data.status`: its status now.
   */
  PENALTY_WRONG_STEP: 'PENALTY_WRONG_STEP',
  /** The penalty was rejected (final): it can't be reviewed, approved, rejected or cancelled. */
  PENALTY_REJECTED: 'PENALTY_REJECTED',
  /** Nobody reviews or approves a penalty given to themselves (owner 2026-11-21). */
  PENALTY_OWN: 'PENALTY_OWN',
  /** The employee belongs to several stages: say in which one the violation happened. */
  PENALTY_STAGE_REQUIRED: 'PENALTY_STAGE_REQUIRED',
  /** The stage given isn't one of the employee's stages. */
  PENALTY_STAGE_INVALID: 'PENALTY_STAGE_INVALID',
  /** §4: a once-per-day violation already has a pending or approved penalty that day. */
  VIOLATION_ONCE_PER_DAY: 'VIOLATION_ONCE_PER_DAY',
  /**
   * §4 (owner 2026-11-20): an earlier penalty of the same violation and employee is still pending,
   * so this one can't be approved yet (approve in date order). `params.date`: the earlier one's date.
   */
  PENALTY_EARLIER_PENDING: 'PENALTY_EARLIER_PENDING',
  /**
   * The same, when that earlier penalty is in a stage the user doesn't see (security review L1):
   * nothing about it — no id, date or level — is given.
   */
  PENALTY_EARLIER_PENDING_ELSEWHERE: 'PENALTY_EARLIER_PENDING_ELSEWHERE',
  /**
   * §4 backdated penalty (owner 2026-11-20): approving it would move up approved penalties, and the
   * request didn't confirm that (`acknowledgedRecount`). `params.count`; `data.recount`: the list.
   */
  PENALTY_RECOUNT_UNCONFIRMED: 'PENALTY_RECOUNT_UNCONFIRMED',
  /** The confirmed recount differs from what approving does now. `params.count`; `data.recount`. */
  PENALTY_RECOUNT_CHANGED: 'PENALTY_RECOUNT_CHANGED',
  /**
   * A penalty it would move up sits in a month whose payroll is approved: recording (and approving)
   * the backdated penalty is refused. `params.month` (`YYYY-MM`).
   */
  PENALTY_RECOUNT_MONTH_LOCKED: 'PENALTY_RECOUNT_MONTH_LOCKED',
  /** The same, when the penalty in the approved month is in a stage the user doesn't see: no month given. */
  PENALTY_RECOUNT_MONTH_LOCKED_ELSEWHERE: 'PENALTY_RECOUNT_MONTH_LOCKED_ELSEWHERE',

  // payroll
  PAYROLL_APPROVED: 'PAYROLL_APPROVED',
  PAYROLL_NOT_APPROVED: 'PAYROLL_NOT_APPROVED',
  /** §6 (2026-11-30): the bank sheet or cash list of an approved run has no line to list. */
  NOTHING_TO_EXPORT: 'NOTHING_TO_EXPORT',
  /** The month's salaries were transferred (Accounting finalized it): it can't go back to HR. */
  PAYROLL_FINALIZED: 'PAYROLL_FINALIZED',
  PAYROLL_RUN_EXISTS: 'PAYROLL_RUN_EXISTS',
  PENDING_PENALTIES: 'PENDING_PENALTIES',
  EMPLOYEE_NOT_IN_RUN: 'EMPLOYEE_NOT_IN_RUN',
  /** §6 separation of duties (owner 2026-11-23): nobody adds or removes an adjustment on their own line. */
  PAYROLL_OWN_LINE: 'PAYROLL_OWN_LINE',
  /** §6 (owner 2026-11-23): whoever adjusted their own line in a run can't approve that run. */
  PAYROLL_APPROVER_ADJUSTED_OWN_LINE: 'PAYROLL_APPROVER_ADJUSTED_OWN_LINE',
  /**
   * §6 (owner 2026-11-23): nobody changes their own pay — the salary, work system, insurance and
   * bank fields of their own employee record, or their own lateness.
   */
  OWN_PAY_CHANGE: 'OWN_PAY_CHANGE',
  /**
   * §6 (owner 2026-11-23): someone who isn't a System admin acts on pay (adjusts or approves payroll,
   * edits a salary) only once their account is linked to their employee record.
   */
  ACCOUNT_NOT_LINKED: 'ACCOUNT_NOT_LINKED',

  // contracts (spec 2026-11-24)
  /** Nobody renews, ends or decides on their own contract — a System admin neither (§2). */
  OWN_CONTRACT: 'OWN_CONTRACT',
  /** The contract was renewed already (edge cases 1, 4). */
  CONTRACT_ALREADY_RENEWED: 'CONTRACT_ALREADY_RENEWED',
  /** The contract already has a decision (not renewed, or ended). */
  CONTRACT_DECIDED: 'CONTRACT_DECIDED',
  /**
   * The contract hasn't started yet (a renewal's next contract, a new one with a future start): it
   * is renewed or decided on only once it is in force.
   */
  CONTRACT_NOT_STARTED: 'CONTRACT_NOT_STARTED',
  /**
   * Only a contract that hasn't started and isn't a renewal's next one is cancelled; a renewal's next
   * contract goes with the contract in force when that is ended.
   */
  CONTRACT_NOT_CANCELLABLE: 'CONTRACT_NOT_CANCELLABLE',
  /** Nobody deactivates their own employee record (§2). */
  OWN_EMPLOYEE: 'OWN_EMPLOYEE',
  /** An early termination request waits for a decision: approve or reject it first. */
  EARLY_TERMINATION_PENDING: 'EARLY_TERMINATION_PENDING',
  /** There is no employee's notice on the contract to withdraw. */
  CONTRACT_NO_NOTICE: 'CONTRACT_NO_NOTICE',
  /** The contract's end has passed: its notice can't be withdrawn. */
  CONTRACT_ENDED: 'CONTRACT_ENDED',
  /** An end date must be today or later, not before the contract's start and not after its end. */
  CONTRACT_END_DATE_INVALID: 'CONTRACT_END_DATE_INVALID',
  /** Ending on that date would cut into a month whose payroll is approved (edge case 9). `params.month`. */
  CONTRACT_END_MONTH_LOCKED: 'CONTRACT_END_MONTH_LOCKED',
  /** Bulk renew: some rows can't be renewed, so nothing was (edge case 3). `params.count`; `data.refused`. */
  CONTRACTS_NOT_RENEWABLE: 'CONTRACTS_NOT_RENEWABLE',
  /** An early termination request is recorded from the first day of term 1 to its last day. */
  EARLY_TERMINATION_OUTSIDE_WINDOW: 'EARLY_TERMINATION_OUTSIDE_WINDOW',
  /** No early termination request waits on this contract (a rejected one can't be re-approved, edge case 8). */
  EARLY_TERMINATION_NOT_PENDING: 'EARLY_TERMINATION_NOT_PENDING',
  /** The contract year's school calendar isn't set (edge case 7): the last day of term 1 is unknown. */
  SCHOOL_CALENDAR_NOT_SET: 'SCHOOL_CALENDAR_NOT_SET',
  /** The calendar's dates must be inside the contract year and in order. */
  SCHOOL_CALENDAR_INVALID: 'SCHOOL_CALENDAR_INVALID',
  /** Only employees whose contract was not renewed or ended, and whose last day passed, are deactivated from Contracts. */
  CONTRACT_NOT_TO_DEACTIVATE: 'CONTRACT_NOT_TO_DEACTIVATE',
  /** The file wasn't uploaded for this contract (`POST /hr/contracts/:id/files`). */
  CONTRACT_FILE_INVALID: 'CONTRACT_FILE_INVALID',
  /** A cancelled contract never started: it gets no signed copy and can't be printed (contract templates). */
  CONTRACT_CANCELLED: 'CONTRACT_CANCELLED',
  /** A signed copy holds at most `params.max` pages (removed ones aside). */
  SIGNED_COPY_PAGE_LIMIT: 'SIGNED_COPY_PAGE_LIMIT',
  /** A new contract: the employee still has an active contract. */
  CONTRACT_ACTIVE_EXISTS: 'CONTRACT_ACTIVE_EXISTS',
  /** A new contract would overlap one the employee already has (contracts never overlap). */
  CONTRACT_OVERLAP: 'CONTRACT_OVERLAP',
  /** Undoing a not-renewing: only the school's own decision, while the contract hasn't ended. */
  CONTRACT_NOT_SCHOOL_DECISION: 'CONTRACT_NOT_SCHOOL_DECISION',

  // contract templates and printed copies (spec 2026-11-24-contract-templates)
  /** The template uses a salary field and the printer may not see this employee's salary (edge case 4). */
  SALARY_NOT_VISIBLE: 'SALARY_NOT_VISIBLE',
  /** A hidden template is out of the print picker; making it a default needs it shown first (edge case 10). */
  TEMPLATE_HIDDEN: 'TEMPLATE_HIDDEN',
  /** An English copy from a template with no English text (edge case 9). */
  NO_ENGLISH_TEXT: 'NO_ENGLISH_TEXT',
  /** Someone saved the template meanwhile (edge cases 12, 15): reload, or start from the new text. */
  TEMPLATE_CHANGED: 'TEMPLATE_CHANGED',
  /** A printed value changed since the preview (edge case 15): check the preview again. */
  VALUES_CHANGED: 'VALUES_CHANGED',
  /** Another template became the work system's default at the same time (edge case 11). `params.workSystem`. */
  TEMPLATE_DEFAULT_TAKEN: 'TEMPLATE_DEFAULT_TAKEN',
  /** Another template already has that English or Arabic name. */
  TEMPLATE_NAME_TAKEN: 'TEMPLATE_NAME_TAKEN',
  /** A template's text is over 200 KB (edge case 23). */
  TEMPLATE_TOO_LONG: 'TEMPLATE_TOO_LONG',
  /** A template's Arabic text is required. */
  TEMPLATE_TEXT_EMPTY: 'TEMPLATE_TEXT_EMPTY',
  /** An optional phrase must hold at least one field (edge case 8). */
  OPTIONAL_PHRASE_NEEDS_FIELD: 'OPTIONAL_PHRASE_NEEDS_FIELD',
  /** The text isn't a document the editor makes (an unknown node, mark or field). */
  CONTRACT_DOCUMENT_INVALID: 'CONTRACT_DOCUMENT_INVALID',
  /** The PDF couldn't be made, or took over 20 s (edge case 16): no copy was kept. */
  PDF_RENDER_FAILED: 'PDF_RENDER_FAILED',
  /** Too many PDFs are being made right now (edge case 17): refused before any render, no copy kept. */
  PDF_RENDER_BUSY: 'PDF_RENDER_BUSY',

  // recruitment (§12, spec 2026-12-03 → Errors and monitoring)
  /** No such job for the caller: unknown, out of their scope, or (the website) not public. Same answer for each. */
  JOB_NOT_FOUND: 'JOB_NOT_FOUND',
  /** Publish or reopen with a deadline before the school's today (edge cases 1, 4). */
  JOB_DEADLINE_PASSED: 'JOB_DEADLINE_PASSED',
  /** The job is archived: fully read-only, it and its applications (G-1). */
  JOB_ARCHIVED: 'JOB_ARCHIVED',
  /** Archive refused: applications still in progress (new through offer). `params.count`. */
  JOB_HAS_OPEN_APPLICATIONS: 'JOB_HAS_OPEN_APPLICATIONS',
  /** Archive refused: hired applications without their employee record (G-1). `params.count`. */
  JOB_HAS_HIRES_WITHOUT_EMPLOYEE: 'JOB_HAS_HIRES_WITHOUT_EMPLOYEE',
  /**
   * A status action that no longer fits the job's status (the screen was stale: someone else
   * published, closed or archived it since). `params.status`, `params.by` (a name, or empty for the
   * system), `params.at` (ISO instant).
   */
  JOB_STATUS_CHANGED: 'JOB_STATUS_CHANGED',
  /** Archive refused on an Open job whose deadline has passed (the nightly close hasn't run): close it first. */
  JOB_CLOSE_FIRST: 'JOB_CLOSE_FIRST',
  /** Only a draft can be deleted (it never had an application). */
  JOB_NOT_DRAFT: 'JOB_NOT_DRAFT',
  /** After the first application only the questions' labels may change (edge case 7). */
  JOB_QUESTIONS_LOCKED: 'JOB_QUESTIONS_LOCKED',
  /** The job isn't accepting at the moment of saving: closed, or past its deadline on the school's clock. */
  JOB_CLOSED: 'JOB_CLOSED',
  /** The privacy notice (or the retention months) changed while the form was open (G-13). */
  PRIVACY_NOTICE_CHANGED: 'PRIVACY_NOTICE_CHANGED',
  /** A bulk reject of more than 200 (G-5). `params.count`: how many were selected. */
  SELECTION_TOO_LARGE: 'SELECTION_TOO_LARGE',
  /** Someone else moved the application since the screen loaded. `params.stage`, `params.by`. */
  APPLICATION_STAGE_CHANGED: 'APPLICATION_STAGE_CHANGED',
  /** That move isn't in the pipeline from the application's stage (e.g. New → Offer). */
  APPLICATION_MOVE_NOT_ALLOWED: 'APPLICATION_MOVE_NOT_ALLOWED',
  /** Bulk reject: some selected applications are hired, withdrawn or moved since; none rejected. `data`: references. */
  APPLICATIONS_NOT_REJECTABLE: 'APPLICATIONS_NOT_REJECTABLE',
  /** Reject the remaining: the number in progress isn't the one the screen showed. `params.count`: the number now. */
  APPLICATIONS_COUNT_CHANGED: 'APPLICATIONS_COUNT_CHANGED',
  /** An employee record was already created from this application (a second save). */
  APPLICATION_ALREADY_LINKED: 'APPLICATION_ALREADY_LINKED',
  /** Back to offer is refused once the employee record exists (edge case 14). */
  APPLICATION_HAS_EMPLOYEE: 'APPLICATION_HAS_EMPLOYEE',
  /** An employee record is created only from a Hired application (plan T6). */
  APPLICATION_NOT_HIRED: 'APPLICATION_NOT_HIRED',
  /**
   * Link an existing employee (G-24): that employee is already linked to another application. (Not
   * `EMPLOYEE_ALREADY_LINKED`, which is a user account's link to an employee.)
   */
  EMPLOYEE_LINKED_TO_APPLICATION: 'EMPLOYEE_LINKED_TO_APPLICATION',
  /** The application was deleted (retention or Delete now): nothing more can be done with it. */
  APPLICATION_DELETED: 'APPLICATION_DELETED',
  /** Nobody acts on their own application (G-6). */
  OWN_APPLICATION: 'OWN_APPLICATION',
  /** Interview rounds are added and changed only while the application is at Interview (owner, 2026-12-05). */
  APPLICATION_NOT_AT_INTERVIEW: 'APPLICATION_NOT_AT_INTERVIEW',
  /** Someone else changed the round since the screen loaded. `params.by` (a name, or empty), `params.at`. */
  INTERVIEW_ROUND_CHANGED: 'INTERVIEW_ROUND_CHANGED',
  /** A cancelled round is kept as it is: no edit, no result. */
  INTERVIEW_ROUND_CANCELLED: 'INTERVIEW_ROUND_CANCELLED',
  /** An application has at most 20 rounds (`RECRUITMENT_LIMITS.roundsMax`). `params.max`. */
  INTERVIEW_ROUNDS_FULL: 'INTERVIEW_ROUNDS_FULL',
  /**
   * An interviewer the caller can't pick: unknown, or outside their `hr.employees.view` scope (400 —
   * the round's form is what's wrong, not the application; cold review, 2026-12-05).
   */
  INTERVIEWER_NOT_AVAILABLE: 'INTERVIEWER_NOT_AVAILABLE',

  // service keys (core/auth, ARCHITECTURE → Public website)
  /**
   * A call to an internal service route (`/internal/website/v1/…`) without a valid service key,
   * not from the server's private network, or carrying a proxy's forwarding header — or a service
   * key sent to any other route (401). One answer for every cause; the cause is logged, never the key.
   */
  SERVICE_KEY_INVALID: 'SERVICE_KEY_INVALID',
  /**
   * The website's internal API is already taking as many submissions as it allows at once (503,
   * with `Retry-After`): the website retries shortly. Never reaches an applicant as such.
   */
  SERVICE_BUSY: 'SERVICE_BUSY',

  // audit log
  /** An `@Audited` handler finished without recording its action (D6b); the change rolled back. */
  AUDIT_NOT_RECORDED: 'AUDIT_NOT_RECORDED',

  // events (core/events)
  /** Only a dead outbox delivery can be retried. */
  OUTBOX_NOT_DEAD: 'OUTBOX_NOT_DEAD',

  // notifications (core/notifications, §11)
  /** A type that can't be turned off (approvals) can't be switched off in the app (409). */
  NOTIFICATION_TYPE_REQUIRED: 'NOTIFICATION_TYPE_REQUIRED',
  /**
   * A channel that can't be used for this (409): a per-type switch on anything but `in_app` (push
   * follows the in-app switch), or a device added for alerts while the server has no VAPID keys.
   */
  CHANNEL_NOT_AVAILABLE: 'CHANNEL_NOT_AVAILABLE',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
export const ERROR_CODES = Object.values(ErrorCode) as ErrorCode[];

/**
 * Values for an error's message, sent as the envelope's `params` (e.g. `TOO_MANY_ATTEMPTS` →
 * `{ count: 12 }`, the minutes left). `count` picks the message's plural form.
 */
export type ErrorParams = Record<string, string | number>;
