import {
  ApplicationStage,
  ErrorCode,
  IN_PROGRESS_STAGES,
  JobStatus,
  MOVE_TARGET_STAGES,
  RECRUITMENT_LIMITS,
  EmployeeStatus,
  type Application,
  type ApplicationEmployee,
  type ApplicationListItem,
  type MoveTargetStage,
  type PermissionKey,
} from '@school-erp/shared';
import type { StatusTone } from '@/shared/components/ui/status-pill';
import { apiErrorText } from '@/shared/lib/api-error';
import { formatDateTime } from '@/shared/lib/format';
import { localName, type Locale, type Translate } from '@/shared/lib/i18n';

/*
 * The application screens' rules for what they show (spec → The pipeline; plan T11): the stage pill,
 * which actions an application offers and why one can't run, and the words for a refusal — the
 * stale move's "who moved it, and when" above all. View only: the API decides every write.
 */

type I18n = { t: Translate; has: (key: string) => boolean; locale: Locale };

/** New (sunflower: waiting for someone), the steps forward (teal), Hired (green), the two ends (grey). */
export const STAGE_LOOK: Record<ApplicationStage, { tone: StatusTone; hollow?: boolean }> = {
  [ApplicationStage.NEW]: { tone: 'accent' },
  [ApplicationStage.SHORTLISTED]: { tone: 'info' },
  [ApplicationStage.INTERVIEW]: { tone: 'info' },
  [ApplicationStage.OFFER]: { tone: 'info' },
  [ApplicationStage.HIRED]: { tone: 'success' },
  [ApplicationStage.REJECTED]: { tone: 'neutral' },
  [ApplicationStage.WITHDRAWN]: { tone: 'neutral', hollow: true },
};

/** Still in progress (new through offer): what bulk reject may tick. A deleted one never. */
export function isRejectable(app: Pick<ApplicationListItem, 'stage' | 'deletedAt'>): boolean {
  return !app.deletedAt && IN_PROGRESS_STAGES.includes(app.stage);
}

/** More than this many ticked is refused before anything is sent (G-5). */
export const BULK_REJECT_MAX = RECRUITMENT_LIMITS.bulkRejectMax;

export type ApplicationActionKind = 'move' | 'reject' | 'withdraw' | 'reopen' | 'deleteNow';

/** One action the application page offers: enabled, or greyed with the reason key (it applies, not now). */
export interface ApplicationAbility {
  id: string;
  kind: ApplicationActionKind;
  /** A move's target, and whether it goes back a step (secondary look). */
  to?: MoveTargetStage;
  back?: boolean;
  /** The reason key (`recruitment.application.reasons.*`) when it can't run now. */
  blocked?: string;
}

const ORDER: readonly ApplicationStage[] = MOVE_TARGET_STAGES;

/**
 * The actions an application offers to a holder of `recruitment.applications.manage` (spec → Stages
 * and actions), in the page's order: the moves the API allows from its stage (forward first, then
 * back), then Reject, Mark withdrawn, Reopen and — with `recruitment.settings.edit` too — Delete
 * now. The moves are only those the stage allows (plus Hired's Back to offer, greyed once the
 * employee record exists); the other four always show, greyed with their reason when they don't
 * apply now. An archived job's applications are read-only: every action greyed with that reason,
 * except Delete now for a privacy request. A deleted application offers nothing.
 */
export function applicationAbilities(
  app: Pick<Application, 'stage' | 'deletedAt' | 'employeeId' | 'actions'> & { job: Pick<Application['job'], 'status'> },
  { manage, deleteNow }: { manage: boolean; deleteNow: boolean },
): ApplicationAbility[] {
  if (!manage || app.deletedAt) return [];
  const archived = app.job.status === JobStatus.ARCHIVED;
  const here = ORDER.indexOf(app.stage);
  // Built in the pipeline's fixed order, never sorted: forward moves first (nearest first), then the
  // way back (the nearest stage first).
  const allowed = new Set<ApplicationStage>(app.actions.moves);
  const isBack = (to: ApplicationStage) => here >= 0 && ORDER.indexOf(to) < here;
  const move = (to: ApplicationStage, back: boolean): ApplicationAbility => ({ id: `move-${to}`, kind: 'move', to: to as MoveTargetStage, back });
  const moves: ApplicationAbility[] = [
    ...ORDER.filter((to) => allowed.has(to) && !isBack(to)).map((to) => move(to, false)),
    ...[...ORDER].reverse().filter((to) => allowed.has(to) && isBack(to)).map((to) => move(to, true)),
  ];
  if (app.stage === ApplicationStage.HIRED && !archived && app.employeeId && !app.actions.moves.includes(ApplicationStage.OFFER)) {
    moves.push({ id: 'move-OFFER', kind: 'move', to: ApplicationStage.OFFER, back: true, blocked: 'backToOfferEmployee' });
  }
  const decided = app.stage === ApplicationStage.REJECTED || app.stage === ApplicationStage.WITHDRAWN;
  const reason = (allowed: boolean, why: string) => (allowed ? undefined : archived ? 'archived' : why);
  const out: ApplicationAbility[] = [
    ...moves,
    { id: 'reject', kind: 'reject', blocked: reason(app.actions.reject, `reject${title(app.stage)}`) },
    { id: 'withdraw', kind: 'withdraw', blocked: reason(app.actions.withdraw, `withdraw${title(app.stage)}`) },
    { id: 'reopen', kind: 'reopen', blocked: reason(app.actions.reopen, decided ? 'reopenNotNow' : 'reopenNotDecided') },
  ];
  if (deleteNow) out.push({ id: 'deleteNow', kind: 'deleteNow', blocked: app.actions.deleteNow ? undefined : 'deleteNowNotDecided' });
  return out;
}

/** `HIRED` → `Hired`: the reason keys name the stage (`rejectHired`, `withdrawRejected`). */
function title(stage: ApplicationStage): string {
  return stage.charAt(0) + stage.slice(1).toLowerCase();
}

/** The reason keys `applicationAbilities` may give, for the copy check. */
export const ABILITY_REASONS = [
  'archived',
  'backToOfferEmployee',
  'rejectHired',
  'rejectRejected',
  'rejectWithdrawn',
  'withdrawHired',
  'withdrawRejected',
  'withdrawWithdrawn',
  'reopenNotDecided',
  'reopenNotNow',
  'deleteNowNotDecided',
] as const;

/** An action's label: a move by its target (forward "Shortlist", back "Back to new"), else its kind. */
export function abilityLabel(ability: ApplicationAbility, t: Translate): string {
  if (ability.kind === 'move' && ability.to) {
    return t(ability.back ? `recruitment.application.actions.back.${ability.to}` : `recruitment.application.actions.forward.${ability.to}`);
  }
  return t(`recruitment.application.actions.${ability.kind}`);
}

/** What a stale write's 409 names: the stage it has now, who moved it (a name, absent for nobody yet) and when. */
interface StaleParams {
  stage?: string;
  by?: string | null;
  at?: string;
}

/**
 * Refusals that mean the application (or its job) changed since the screen loaded it: someone moved
 * it, rejected or deleted it, archived its job, or made its employee record. Each gets the stale
 * notice with Reload, never a dialog left to retry.
 */
const STALE_CODES: readonly unknown[] = [
  ErrorCode.APPLICATION_STAGE_CHANGED,
  ErrorCode.APPLICATION_MOVE_NOT_ALLOWED,
  ErrorCode.APPLICATION_DELETED,
  ErrorCode.APPLICATION_HAS_EMPLOYEE,
  ErrorCode.APPLICATION_ALREADY_LINKED,
  ErrorCode.APPLICATION_NOT_HIRED,
  ErrorCode.APPLICATIONS_NOT_REJECTABLE,
  ErrorCode.JOB_ARCHIVED,
  // Interview rounds (owner, 2026-12-05): moved off Interview, a colleague changed or cancelled the round.
  ErrorCode.APPLICATION_NOT_AT_INTERVIEW,
  ErrorCode.INTERVIEW_ROUND_CHANGED,
  ErrorCode.INTERVIEW_ROUND_CANCELLED,
];

export function isApplicationStale(res: { error?: unknown }): boolean {
  return STALE_CODES.includes(res.error);
}

/**
 * The text for a refused application write in the screen's language. A stale move says who moved it
 * to which stage and when (409 `APPLICATION_STAGE_CHANGED`: "Mona moved this application to Interview
 * on 3 Feb 2027, 10:00 AM…"); with no name (only the website's submission so far, or a deleted user)
 * the generic wording without one. Any other stale refusal says the application changed, then its
 * own reason. One's own application has its own words. Anything else is its `errors.<CODE>` message.
 */
export function applicationErrorText(res: { error?: unknown; message?: unknown; params?: unknown; data?: unknown }, i18n: I18n): string {
  if (res.error === ErrorCode.APPLICATION_STAGE_CHANGED) {
    const p = { ...((res.data ?? {}) as StaleParams), ...((res.params ?? {}) as StaleParams) };
    const stage = p.stage && i18n.has(`recruitment.stage.${p.stage}`) ? i18n.t(`recruitment.stage.${p.stage}`) : '';
    if (stage && p.at) {
      const when = formatDateTime(p.at, i18n.locale);
      return p.by
        ? i18n.t('recruitment.application.stale.byPerson', { name: p.by, stage, when })
        : i18n.t('recruitment.application.stale.generic', { stage, when });
    }
    return i18n.t('recruitment.application.stale.changed');
  }
  if (res.error === ErrorCode.OWN_APPLICATION) return i18n.t('recruitment.application.stale.own');
  // A colleague changed the round meanwhile: who (a removed user or none: "Someone else").
  if (res.error === ErrorCode.INTERVIEW_ROUND_CHANGED) {
    const p = { ...((res.data ?? {}) as StaleParams), ...((res.params ?? {}) as StaleParams) };
    return i18n.t('errors.INTERVIEW_ROUND_CHANGED', { by: p.by || i18n.t('recruitment.application.rounds.someone') });
  }
  if (res.error === ErrorCode.APPLICATION_NOT_AT_INTERVIEW || res.error === ErrorCode.INTERVIEW_ROUND_CANCELLED) {
    return apiErrorText(res, i18n);
  }
  // Someone created or linked its employee record meanwhile: who it is now (the 409's `data.employee`).
  const linked = res.error === ErrorCode.APPLICATION_ALREADY_LINKED ? employeeOf(res.data) : null;
  if (linked) return i18n.t('recruitment.application.stale.linked', { employee: employeeLabel(linked, i18n.locale) });
  if (isApplicationStale(res)) {
    const reason = apiErrorText(res, i18n);
    return [i18n.t('recruitment.application.stale.changed'), reason].filter(Boolean).join(' ');
  }
  return apiErrorText(res, i18n) || i18n.t('errors.INTERNAL_ERROR');
}

/** The references a bulk reject refused (409 `APPLICATIONS_NOT_REJECTABLE`'s `data`). */
export function refusedReferences(res: { data?: unknown }): string[] {
  return Array.isArray(res.data) ? res.data.filter((r): r is string => typeof r === 'string') : [];
}

/** A CV's kind from its type: a PDF opens in a tab, a Word file downloads (never rendered). */
export function cvKind(cv: NonNullable<ApplicationListItem['cv']>): 'pdf' | 'docx' {
  return cv.mimeType === 'application/pdf' || (!cv.mimeType && /\.pdf$/i.test(cv.url)) ? 'pdf' : 'docx';
}

/** `245760` → `240 KB`; `1572864` → `1.5 MB`. */
export function fileSizeText(bytes: number | null, t: Translate): string | null {
  if (bytes === null) return null;
  if (bytes < 1024 * 1024) return t('recruitment.application.cv.kb', { size: Math.max(1, Math.round(bytes / 1024)) });
  return t('recruitment.application.cv.mb', { size: (Math.round((bytes / (1024 * 1024)) * 10) / 10).toFixed(1) });
}

// ── Hired → employee (plan T12) ─────────────────────────────────────────────

/**
 * Create employee record: the application's manage key, HR's create — and, since HR's create sets the
 * pay, only who sees every salary may use it (R7; the API refuses anyone else). The session carries
 * keys, not their scopes: the salary key stands for it here, as HR's own Add employee form shows its
 * salary fields with it. The same requirement guards the form's route (`SCREENS.recruitmentApplicationEmployee`).
 */
export const CREATE_EMPLOYEE_KEYS: readonly PermissionKey[] = [
  'recruitment.applications.view',
  'recruitment.applications.manage',
  'hr.employees.create',
  'hr.employees.view_salary',
];

/** Link an existing employee (G-24): the application's manage key and seeing employees (the API checks the one chosen). */
export const LINK_EMPLOYEE_KEYS: readonly PermissionKey[] = ['recruitment.applications.view', 'recruitment.applications.manage', 'hr.employees.view'];

/** `EMP-0123 · منى أحمد`: the employee as the application and its refusals name them, in the page's language. */
export function employeeLabel(employee: Pick<ApplicationEmployee, 'code' | 'nameEn' | 'nameAr'>, locale: Locale): string {
  const name = localName(employee, locale) || employee.nameEn || employee.nameAr;
  return `${employee.code} · ${name}`;
}

/**
 * Create employee record couldn't open (the draft's 409): the route goes back to the application with
 * the refusal's code in this query parameter, and the application's toast says why.
 */
export const EMPLOYEE_FORM_CLOSED_PARAM = 'employeeForm';

/** The toast's key under `recruitment.application.employee.closed` for a draft refusal's code. */
export function employeeFormClosedKey(code: string): 'linked' | 'notHired' | 'archived' | 'generic' {
  if (code === ErrorCode.APPLICATION_ALREADY_LINKED) return 'linked';
  if (code === ErrorCode.APPLICATION_NOT_HIRED) return 'notHired';
  if (code === ErrorCode.JOB_ARCHIVED) return 'archived';
  return 'generic';
}

/** The employee a 409's `data` names (`{ employee: {id, code, nameEn, nameAr, status} }`), or null. */
export function employeeOf(data: unknown): ApplicationEmployee | null {
  const employee = (data as { employee?: Partial<ApplicationEmployee> } | null | undefined)?.employee;
  if (!employee || typeof employee.id !== 'string' || typeof employee.code !== 'string') return null;
  return {
    id: employee.id,
    code: employee.code,
    nameEn: employee.nameEn ?? '',
    nameAr: employee.nameAr ?? '',
    status: employee.status === EmployeeStatus.INACTIVE ? EmployeeStatus.INACTIVE : EmployeeStatus.ACTIVE,
  };
}
