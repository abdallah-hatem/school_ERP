import {
  ApplicationStage,
  JobQuestionType,
  JobStatus,
  WorkSystem,
  type Application,
  type ApplicationListItem,
  type ApplicationStageCounts,
  type Job,
  type JobListItem,
  type SessionUser,
} from '@school-erp/shared';
import type { AnchorHTMLAttributes, ReactElement, ReactNode } from 'react';
import { renderWithI18n } from '@/test/render';
import type { Locale } from '@/shared/lib/i18n';
import { RecruitmentI18n } from '../messages';

/** Test data for the jobs screens (plan T10). Dates are fixed: "today" is 11 Jan 2027 (scenario 1). */

export const TODAY = '2027-01-11';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const DEPARTMENT = { id: id(10), nameEn: 'Teaching', nameAr: 'التدريس', isActive: true };
export const PRIMARY = { id: id(20), nameEn: 'Primary', nameAr: 'الابتدائي', isActive: true };

export function counts(partial: Partial<Record<ApplicationStage, number>> = {}): ApplicationStageCounts {
  const all = {
    [ApplicationStage.NEW]: 0,
    [ApplicationStage.SHORTLISTED]: 0,
    [ApplicationStage.INTERVIEW]: 0,
    [ApplicationStage.OFFER]: 0,
    [ApplicationStage.HIRED]: 0,
    [ApplicationStage.REJECTED]: 0,
    [ApplicationStage.WITHDRAWN]: 0,
    ...partial,
  };
  const total = Object.values(all).reduce((n, v) => n + v, 0);
  const inProgress = all.NEW + all.SHORTLISTED + all.INTERVIEW + all.OFFER;
  return { ...all, total, inProgress };
}

export function listItem(overrides: Partial<JobListItem> = {}): JobListItem {
  return {
    id: id(1),
    publicId: 'ab12cd34',
    titleEn: 'Maths teacher',
    titleAr: 'معلم رياضيات',
    status: JobStatus.DRAFT,
    department: DEPARTMENT,
    stage: PRIMARY,
    otherStages: [],
    employmentType: WorkSystem.FULL_TIME,
    openings: 1,
    deadline: '2027-01-31',
    accepting: false,
    publishedAt: null,
    closedAt: null,
    closedHow: null,
    archivedAt: null,
    createdAt: '2027-01-04T08:00:00.000Z',
    updatedAt: '2027-01-04T08:00:00.000Z',
    applications: counts(),
    openingsFilled: false,
    hiredWithoutEmployee: 0,
    // A complete draft with a deadline ahead: Publish would go through.
    publishable: (overrides.status ?? JobStatus.DRAFT) === JobStatus.DRAFT,
    publishMissing: [],
    ...overrides,
  };
}

export function job(overrides: Partial<Job> = {}): Job {
  return {
    ...listItem(),
    jobTitle: null,
    descriptionEn: 'We are looking for a maths teacher.',
    descriptionAr: null,
    requirementsEn: null,
    requirementsAr: null,
    questions: [
      { id: id(100), labelEn: 'Do you hold a teaching licence?', labelAr: 'هل لديك رخصة تدريس؟', type: JobQuestionType.YES_NO, required: true, sortOrder: 0 },
    ],
    questionsLocked: false,
    statusChange: null,
    createdBy: 'Hana',
    updatedBy: 'Hana',
    ...overrides,
  };
}

/** An application's row (plan T11): APP-0012, New, with a PDF CV, on the Open "Maths teacher". */
export function applicationItem(overrides: Partial<ApplicationListItem> = {}): ApplicationListItem {
  return {
    id: id(500),
    reference: 'APP-0012',
    job: { id: id(1), publicId: 'ab12cd34', titleEn: 'Maths teacher', titleAr: 'معلم رياضيات', status: JobStatus.OPEN },
    fullName: 'Nour Hassan',
    email: 'nour@mail.com',
    phone: '01001234567',
    stage: ApplicationStage.NEW,
    decidedFromStage: null,
    appliedAt: '2027-02-03T08:00:00.000Z',
    appliedAgainCount: 0,
    appliedAgainAt: null,
    decidedAt: null,
    deletedAt: null,
    rating: { average: null, count: 0 },
    round: null,
    cv: { url: `/files/recruitment-cvs/${id(500)}`, mimeType: 'application/pdf', sizeBytes: 245_760 },
    ...overrides,
  };
}

/** One application with everything its page shows; `actions` as the API gives them for New. */
export function application(overrides: Partial<Application> = {}): Application {
  return {
    ...applicationItem(),
    nationalId: null,
    note: null,
    language: 'en',
    consentAt: '2027-02-03T08:00:00.000Z',
    privacyNoticeVersion: 1,
    rejectionReason: null,
    rejectionNote: null,
    rounds: [],
    employeeId: null,
    employee: null,
    stageChange: null,
    deletionReason: null,
    deletionNote: null,
    answers: [{ questionId: id(100), labelEn: 'Do you hold a teaching licence?', labelAr: 'هل لديك رخصة تدريس؟', type: JobQuestionType.YES_NO, valueText: null, valueBool: true }],
    notes: [],
    ratings: { average: null, count: 0, mine: null, items: [] },
    otherApplications: [],
    actions: { moves: [ApplicationStage.SHORTLISTED], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
    ...overrides,
  };
}

export function renderRecruitment(ui: ReactElement, { locale = 'en', session }: { locale?: Locale; session?: SessionUser | null } = {}) {
  return renderWithI18n(<RecruitmentI18n locale={locale}>{ui}</RecruitmentI18n>, {
    locale,
    ...(session === undefined ? {} : { session }),
  });
}

export function MockLink(props: AnchorHTMLAttributes<HTMLAnchorElement> & { children: ReactNode; scroll?: boolean }) {
  const anchor = { ...props };
  delete anchor.scroll;
  return <a {...anchor} onClick={(e) => e.preventDefault()} />;
}

export const ok = <T,>(data: T) => ({ success: true as const, status: 200, data });
export const page = <T,>(data: T[]) => ({ success: true as const, status: 200, data, meta: { total: data.length, page: 1, limit: 20 } });
