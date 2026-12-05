'use client';

import {
  EmployeeStatus,
  ErrorCode,
  JobStatus,
  type Application,
  type ApplicationEmployee,
  type CreateEmployeeRequest,
  type EmployeeDraft,
  type EmployeeSummary,
  type NamedRef,
} from '@school-erp/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
// eslint-disable-next-line no-restricted-imports -- the arrival notice reports the draft's 409, refused on the server before a redirect: no response reaches the browser for handleResponse to toast
import { toast } from 'sonner';
import { useCan } from '@/core/auth';
import { EmployeeForm, EmployeesI18n, GET_EMPLOYEES, type EmployeeFormSource, type EmployeeSaveRefusal } from '@/modules/hr';
import { callApi } from '@/lib/callApi';
import type { ApiResult } from '@/lib/types';
import { PageHeader } from '@/shared/components/layout/page-header';
import { Button } from '@/shared/components/ui/button';
import { Combobox } from '@/shared/components/ui/combobox';
import { Dialog, DialogClose, DialogContent } from '@/shared/components/ui/dialog';
import { StatusPill } from '@/shared/components/ui/status-pill';
import { PICKER_PAGE, useServerOptions } from '@/shared/hooks/use-server-options';
import { localName, type Locale } from '@/shared/lib/i18n';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { CREATE_EMPLOYEE_FROM_APPLICATION, LINK_APPLICATION_EMPLOYEE } from '../apis';
import {
  applicationErrorText,
  CREATE_EMPLOYEE_KEYS,
  EMPLOYEE_FORM_CLOSED_PARAM,
  employeeFormClosedKey,
  employeeLabel,
  employeeOf,
  isApplicationStale,
  LINK_EMPLOYEE_KEYS,
} from '../lib/application-text';
import { jobTitle } from '../lib/job-text';
import { StaleNotice } from './job-bits';

/*
 * Hired → employee (plan T12; spec → Hired → employee, G-2, G-3, G-24): on a Hired application, its
 * employee record (code · name · active or inactive) once linked, else "Create employee record" —
 * HR's own Add employee form, pre-filled — and "Link an existing employee". The API decides; these
 * only show what applies (greyed with the reason when it can't run now).
 */

type Failure = { error?: unknown; message?: unknown; params?: unknown; data?: unknown };

/** "Employee record: EMP-0123 · منى أحمد · Active", linked to the employee's page for whoever may open it. */
export function EmployeeRecordLine({ employee, employeesHref }: { employee: ApplicationEmployee; employeesHref: string }) {
  const { t, locale } = useTranslation();
  const canOpen = useCan()('hr.employees.view');
  const label = employeeLabel(employee, locale);
  const active = employee.status === EmployeeStatus.ACTIVE;
  return (
    <div data-testid="employee-record" className="flex flex-col gap-1.5 rounded-xl bg-muted px-3.5 py-2.5">
      <h3 className="text-xs text-muted-foreground">{t('recruitment.application.employee.record')}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        <li className="font-semibold break-words">
          {canOpen ? (
            <Link href={`${employeesHref}/${employee.id}`} className="text-primary hover:underline">
              {label}
            </Link>
          ) : (
            label
          )}
        </li>
        <li>
          <StatusPill tone={active ? 'success' : 'neutral'} hollow={!active}>
            {t(`recruitment.application.employee.status.${employee.status}`)}
          </StatusPill>
        </li>
      </ul>
    </div>
  );
}

/**
 * The Hired part of the stage card: the employee record once there is one; until then "Hired —
 * employee record not created yet" with Create employee record (for who may create employees and
 * sees every salary — HR's create refuses anyone else) and Link an existing employee (for who may
 * see employees), each greyed with its reason when the application can't get a record now.
 */
export function HiredEmployee({
  app,
  employeesHref,
  createHref,
  busy,
  onLink,
}: {
  app: Application;
  employeesHref: string;
  /** The "from application" Add employee form's route. */
  createHref: string;
  busy: boolean;
  onLink: () => void;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const reasonId = useId();
  if (app.employee) return <EmployeeRecordLine employee={app.employee} employeesHref={employeesHref} />;
  // Linked, but the record isn't sent (never from the API): nothing more to offer.
  if (app.employeeId) return null;
  const create = can(CREATE_EMPLOYEE_KEYS);
  const link = can(LINK_EMPLOYEE_KEYS);
  const allowed = app.actions.createEmployee;
  const reason = allowed
    ? null
    : t(app.job.status === JobStatus.ARCHIVED ? 'recruitment.application.reasons.archived' : 'recruitment.application.reasons.createEmployeeNotNow');
  return (
    <div data-testid="hire" className="flex flex-col gap-2">
      <p className="text-sm">{t('recruitment.application.employee.notYet')}</p>
      {create || link ? (
        <ul className="flex flex-col gap-2">
          {create ? (
            <li className="flex flex-col gap-1">
              {allowed && !busy ? (
                <Button asChild variant="primary" className="w-full cursor-pointer justify-center">
                  <Link href={createHref}>{t('recruitment.application.employee.create')}</Link>
                </Button>
              ) : (
                <Button variant={allowed ? 'primary' : 'secondary'} className="w-full justify-center" disabled aria-describedby={reason ? `${reasonId}-create` : undefined}>
                  {t('recruitment.application.employee.create')}
                </Button>
              )}
              {reason ? (
                <p id={`${reasonId}-create`} className="text-xs text-muted-foreground">
                  {reason}
                </p>
              ) : null}
            </li>
          ) : null}
          {link ? (
            <li className="flex flex-col gap-1">
              <Button
                variant="secondary"
                className="w-full cursor-pointer justify-center"
                disabled={!allowed || busy}
                aria-describedby={`${reasonId}-link`}
                onClick={onLink}
              >
                {t('recruitment.application.employee.link')}
              </Button>
              <p id={`${reasonId}-link`} className="text-xs text-muted-foreground">
                {reason ?? t('recruitment.application.employee.linkHint')}
              </p>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

/** An employee as the link picker lists them: "EMP-0123 · Name", their department lighter. */
function employeeChoice(e: EmployeeSummary, locale: 'en' | 'ar') {
  return { value: e.id, label: employeeLabel(e, locale), hint: localName(e.department, locale) };
}

/**
 * Link an existing employee (G-24): one employee chosen from HR's list — searched by the API as the
 * person types, never in the browser — then `POST …/employee-link`. "Already linked to another
 * application" stays in the dialog; a stale application (someone linked or created it meanwhile)
 * closes it and the page's notice says who, with Reload.
 */
export function LinkEmployeeDialog({
  app,
  open,
  onOpenChange,
  onLinked,
  onStale,
}: {
  app: Pick<Application, 'id' | 'reference'>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLinked: () => void;
  onStale: (message: string) => void;
}) {
  const { t, has, locale } = useTranslation();
  const formId = useId();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<{ value: string; label: string; hint?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const search = useServerOptions<EmployeeSummary>({
    // HR's own employee list read: the employees the caller may view, any status (a former
    // employee is linked too), searched by the API.
    load: (q) => GET_EMPLOYEES({ search: q, limit: PICKER_PAGE }),
    toOption: (e) => employeeChoice(e, locale),
    selected: chosen,
  });

  function change(next: boolean) {
    if (busy) return;
    if (!next) {
      setEmployeeId(null);
      setChosen(null);
      setError(null);
    }
    onOpenChange(next);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!employeeId) {
      setError(t('recruitment.application.linkDialog.required'));
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await callApi(LINK_APPLICATION_EMPLOYEE(app.id, employeeId), {
        showErrorToast: false,
        showSuccessToast: true,
        successMessage: t('recruitment.application.done.employeeLinked', {
          employee: chosen?.label ?? '',
          reference: app.reference,
        }),
      });
      if (res.unauthorized) return;
      if (res.success) {
        onOpenChange(false);
        setEmployeeId(null);
        setChosen(null);
        onLinked();
        return;
      }
      const failure = res as Failure;
      if (isApplicationStale(failure) || failure.error === ErrorCode.OWN_APPLICATION) {
        onOpenChange(false);
        onStale(applicationErrorText(failure, { t, has, locale }));
        return;
      }
      setError(applicationErrorText(failure, { t, has, locale }));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  // The reference stays one left-to-right piece: in Arabic "APP-0010" must not break at its hyphen.
  const [titleBefore, titleAfter = ''] = t('recruitment.application.linkDialog.title', { reference: app.reference }).split(app.reference);

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        size="md"
        title={
          <>
            {titleBefore}
            <bdi dir="ltr" className="whitespace-nowrap">
              {app.reference}
            </bdi>
            {titleAfter}
          </>
        }
        description={t('recruitment.application.linkDialog.body')}
        closeLabel={t('ui.dialog.close')}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" className="cursor-pointer" disabled={busy}>
                {t('ui.dialog.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" form={formId} variant="primary" className="cursor-pointer" loading={busy}>
              {t('recruitment.application.linkDialog.submit')}
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={(e) => void submit(e)} className="flex flex-col gap-2" noValidate>
          <label htmlFor={`${formId}-employee`} className="text-sm font-semibold">
            {t('recruitment.application.linkDialog.employee')}
          </label>
          <Combobox
            id={`${formId}-employee`}
            server={search}
            value={employeeId}
            onValueChange={(value) => {
              setEmployeeId(value);
              setChosen(search.options.find((o) => o.value === value) ?? null);
              setError(null);
            }}
            placeholder={t('recruitment.application.linkDialog.placeholder')}
            searchPlaceholder={t('recruitment.application.linkDialog.search')}
            emptyText={t('recruitment.application.linkDialog.empty')}
            noMatchesText={t('recruitment.application.linkDialog.noMatches')}
            disabled={busy}
            aria-invalid={error ? true : undefined}
          />
          {error ? (
            <p role="alert" className="rounded-xl bg-destructive-soft px-3.5 py-2.5 text-sm font-semibold text-destructive-ink">
              {error}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A national ID that already belongs to an employee the user may view (the create's 409
 * `DUPLICATE_NATIONAL_ID` names them, G-24): "This national ID belongs to EMP-0123 · Name
 * (inactive)" and **Link this employee instead**, which links the application to that record.
 */
function DuplicateNationalId({ holder, app, applicationHref }: { holder: ApplicationEmployee; app: Pick<Application, 'id' | 'reference'>; applicationHref: string }) {
  const { t, has, locale } = useTranslation();
  const router = useRouter();
  const canLink = useCan()(LINK_EMPLOYEE_KEYS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState<string | null>(null);
  const label = employeeLabel(holder, locale);

  async function link() {
    if (busy) return;
    setBusy(true);
    setError(null);
    let done = false;
    try {
      const res = await callApi(LINK_APPLICATION_EMPLOYEE(app.id, holder.id), {
        showErrorToast: false,
        showSuccessToast: true,
        successMessage: t('recruitment.application.done.employeeLinked', { employee: label, reference: app.reference }),
      });
      if (res.unauthorized) return;
      if (res.success) {
        done = true;
        router.push(applicationHref);
        router.refresh();
        return;
      }
      const failure = res as Failure;
      if (isApplicationStale(failure) || failure.error === ErrorCode.OWN_APPLICATION) setStale(applicationErrorText(failure, { t, has, locale }));
      else setError(applicationErrorText(failure, { t, has, locale }));
    } finally {
      // Linked: the button stays busy through the way back to the application.
      if (!done) setBusy(false);
    }
  }

  if (stale) return <StaleNotice message={stale} onReload={() => backTo(router, applicationHref)} />;
  return (
    <section role="alert" data-testid="duplicate-national-id" className="flex flex-col gap-3 rounded-2xl border border-warning bg-warning-soft px-4 py-3 text-warning-ink">
      <ul className="flex flex-col gap-1 text-sm">
        <li className="font-semibold break-words">
          {t(holder.status === EmployeeStatus.INACTIVE ? 'recruitment.application.employee.duplicateInactive' : 'recruitment.application.employee.duplicate', {
            employee: label,
          })}
        </li>
        {canLink ? <li>{t('recruitment.application.employee.duplicateBody')}</li> : null}
      </ul>
      {error ? <p className="text-sm font-semibold text-destructive-ink">{error}</p> : null}
      {canLink ? (
        <Button type="button" variant="secondary" className="cursor-pointer self-start" loading={busy} onClick={() => void link()}>
          {t('recruitment.application.employee.linkInstead')}
        </Button>
      ) : null}
    </section>
  );
}

function backTo(router: ReturnType<typeof useRouter>, href: string) {
  router.push(href);
  router.refresh();
}

/**
 * The draft's choices as the Add employee form's values: the name in its script's field, a missing
 * item left for HR (G-3), and the job's other stages in "Also teaches in" (owner, 2026-12-05),
 * named in `locale` — HR may change them before saving.
 */
export function draftToFormValues(draft: EmployeeDraft, locale: Locale) {
  return {
    nameEn: draft.nameEn,
    nameAr: draft.nameAr,
    phone: draft.phone,
    email: draft.email ?? '',
    nationalId: draft.nationalId ?? '',
    stageId: draft.stageId ?? '',
    otherStages: draft.otherStages.map((s) => ({ id: s.id, label: localName(s, locale) })),
    departmentId: draft.departmentId ?? '',
    jobTitleId: draft.jobTitleId ?? '',
    workSystem: draft.workSystem ?? '',
  };
}

/**
 * Back on the application because Create employee record couldn't open (its draft's 409: already
 * linked, no longer hired, the job archived): a toast says why, once, and the address loses the reason.
 */
export function EmployeeFormClosedNotice() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const shown = useRef(false);
  useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get(EMPLOYEE_FORM_CLOSED_PARAM);
    if (!reason || shown.current) return;
    shown.current = true;
    toast.info(t(`recruitment.application.employee.closed.${employeeFormClosedKey(reason)}`));
    router.replace(pathname, { scroll: false });
  }, [t, router, pathname]);
  return null;
}

/**
 * Create employee record (plan T12): HR's own Add employee form in its "from application" mode —
 * pre-filled from the draft, the hire-date note (not in the future, G-2), saved through
 * `POST …/employee` (the employee and the link in one transaction), then back to the application,
 * which shows the record. A national ID already used: its holder with "Link this employee instead"
 * when the API names them, else HR's usual message under the field. A refusal meaning the
 * application changed meanwhile (already linked, moved back, archived): who or why, with Reload.
 */
export function EmployeeFromApplication({
  app,
  draft,
  selected,
  recruitmentHref,
  employeesHref,
  hasManagerCandidates,
  contractExtra,
}: {
  app: Application;
  draft: EmployeeDraft;
  /** The draft's stage, department and job title by name (the pickers show them at once). */
  selected: { stage: NamedRef | null; department: NamedRef | null; jobTitle: NamedRef | null };
  recruitmentHref: string;
  employeesHref: string;
  hasManagerCandidates: boolean;
  contractExtra?: ReactNode;
}) {
  const { t, has, locale } = useTranslation();
  const router = useRouter();
  const applicationHref = `${recruitmentHref}/applications/${app.id}`;
  const source = useMemo<EmployeeFormSource>(
    () => ({
      values: draftToFormValues(draft, locale),
      selected,
      doneHref: applicationHref,
      cancelHref: applicationHref,
      save: async (body: CreateEmployeeRequest): Promise<ApiResult<{ id: string }>> => {
        const res = await CREATE_EMPLOYEE_FROM_APPLICATION(app.id, body);
        if (!res.success) return res;
        const employeeId = res.data?.employeeId;
        // Saved but not linked to a record we can name: say so rather than return as if done.
        if (!employeeId) return { success: false, status: res.status, message: t('recruitment.application.employee.noRecord') };
        return { ...res, data: { id: employeeId } };
      },
      refusal: (res: EmployeeSaveRefusal) => {
        const holder = res.error === ErrorCode.DUPLICATE_NATIONAL_ID ? employeeOf(res.data) : null;
        if (holder) return <DuplicateNationalId key={holder.id} holder={holder} app={app} applicationHref={applicationHref} />;
        if (isApplicationStale(res) || res.error === ErrorCode.OWN_APPLICATION) {
          return <StaleNotice message={applicationErrorText(res, { t, has, locale })} onReload={() => backTo(router, applicationHref)} />;
        }
        return null;
      },
    }),
    [draft, selected, applicationHref, app, t, has, locale, router],
  );
  return (
    <EmployeesI18n locale={locale}>
      <EmployeeForm
        basePath={employeesHref}
        source={source}
        fieldHints={{ hireDate: t('recruitment.application.employee.hireDateHint') }}
        hasManagerCandidates={hasManagerCandidates}
        contractExtra={contractExtra}
        header={<FromApplicationHeader app={app} recruitmentHref={recruitmentHref} />}
      />
    </EmployeesI18n>
  );
}

/** "Create employee record" — from APP-0012 · the applicant, under the way back to the job and the application. */
export function FromApplicationHeader({ app, recruitmentHref }: { app: Pick<Application, 'id' | 'reference' | 'fullName' | 'job'>; recruitmentHref: string }) {
  const { t, locale } = useTranslation();
  const job = jobTitle(app.job, { t, locale });
  return (
    <PageHeader
      title={t('recruitment.application.employee.formTitle')}
      description={t('recruitment.application.employee.formDescription', { reference: app.reference, name: app.fullName ?? '' })}
      breadcrumbs={[
        { label: t('recruitment.title') },
        { label: t('recruitment.jobs.title'), href: `${recruitmentHref}/jobs` },
        { label: job, href: `${recruitmentHref}/jobs/${app.job.id}` },
        { label: app.reference, href: `${recruitmentHref}/applications/${app.id}` },
        { label: t('recruitment.application.employee.formTitle') },
      ]}
      breadcrumbsLabel={t('ui.shell.breadcrumbs')}
    />
  );
}
