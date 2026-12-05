// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/en/recruitment/applications/x/employee',
  redirect: vi.fn(),
}));
vi.mock('next/link', async () => ({ default: (await import('../test/fixtures')).MockLink }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../apis', () => ({
  CREATE_EMPLOYEE_FROM_APPLICATION: vi.fn(),
  LINK_APPLICATION_EMPLOYEE: vi.fn(),
}));
// HR's own form, drawn for real: only its endpoints are stood in for (the pickers ask them on opening).
vi.mock('@/modules/hr/employees/apis', () => ({
  CREATE_EMPLOYEE: vi.fn(),
  UPDATE_EMPLOYEE: vi.fn(),
  UPLOAD_EMPLOYEE_PHOTO: vi.fn(),
  REMOVE_EMPLOYEE_PHOTO: vi.fn(),
  GET_DEPARTMENTS: vi.fn(),
  GET_STAGES: vi.fn(),
  GET_JOB_TITLES: vi.fn(),
  GET_EMPLOYEE_GRADES: vi.fn(),
  GET_MANAGER_OPTIONS: vi.fn(),
  GET_EMPLOYEES: vi.fn(),
}));

import { ApplicationStage, WorkSystem, type EmployeeDraft } from '@school-erp/shared';
import { application, renderRecruitment } from '../test/fixtures';
import { EmployeeFromApplication } from './hire';

/*
 * Create employee record (plan T12, scenario 26) through HR's real Add employee form: the draft's
 * name lands in the field of its script, the job's items in their pickers (named at once), a job
 * with no job title leaves that picker for HR (G-3), and the hire-date note sits under its field.
 */

const PRIMARY = { id: 's-pri', nameEn: 'Primary', nameAr: 'الابتدائي' };
const MATHS = { id: 'd-math', nameEn: 'Maths', nameAr: 'الرياضيات' };
const TEACHER = { id: 'j-teacher', nameEn: 'Teacher', nameAr: 'معلم' };

function draft(overrides: Partial<EmployeeDraft> = {}): EmployeeDraft {
  return {
    applicationId: application().id,
    reference: 'APP-0040',
    nameEn: '',
    nameAr: 'منى أحمد',
    phone: '01005556667',
    email: 'mona.a@mail.com',
    nationalId: '29001011234567',
    stageId: PRIMARY.id,
    otherStages: [],
    departmentId: MATHS.id,
    jobTitleId: null,
    workSystem: WorkSystem.PART_TIME_4,
    ...overrides,
  };
}

function renderForm(d: EmployeeDraft, locale: 'en' | 'ar' = 'en') {
  const app = application({ reference: d.reference, fullName: d.nameAr || d.nameEn, stage: ApplicationStage.HIRED });
  return renderRecruitment(
    <EmployeeFromApplication
      app={app}
      draft={d}
      selected={{ stage: PRIMARY, department: MATHS, jobTitle: d.jobTitleId ? TEACHER : null }}
      recruitmentHref={`/${locale}/recruitment`}
      employeesHref={`/${locale}/employees`}
      hasManagerCandidates
    />,
    { locale },
  );
}

const value = (name: RegExp) => (screen.getByRole('textbox', { name }) as HTMLInputElement).value;

describe('Create employee record — HR’s form, pre-filled from the application', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('S26 — an Arabic name goes in the Arabic field (English left to type); contacts, stage, department and work system filled; no job title → HR picks (G-3)', () => {
    renderForm(draft());
    expect(screen.getByRole('heading', { level: 1, name: 'Create employee record' })).toBeTruthy();
    expect(screen.getByText('From APP-0040 · منى أحمد. What the applicant and the job gave is filled in; complete the rest.')).toBeTruthy();
    expect(value(/Full name in Arabic/)).toBe('منى أحمد');
    expect(value(/Full name in English/)).toBe('');
    expect(value(/National ID/)).toBe('29001011234567');
    expect(value(/Email/)).toBe('mona.a@mail.com');
    expect(screen.getByRole('combobox', { name: /Main stage/ }).textContent).toContain('Primary');
    expect(screen.getByRole('combobox', { name: /Department/ }).textContent).toContain('Maths');
    expect(screen.getByRole('combobox', { name: /Job title/ }).textContent).toContain('Choose a job title');
    expect(screen.getByRole('combobox', { name: /Work system/ }).textContent).toContain('Part-time');
    // G-2: the hire date can't be in the future — said under the field, before any save.
    expect(screen.getByText('Can’t be in the future. Someone who starts later gets their record on or after their first day.')).toBeTruthy();
  });

  it('a Latin name goes in the English field; a job with a job title fills it; Cancel goes back to the application', () => {
    renderForm(draft({ nameEn: 'Mona Ahmed', nameAr: '', jobTitleId: TEACHER.id }));
    expect(value(/Full name in English/)).toBe('Mona Ahmed');
    expect(value(/Full name in Arabic/)).toBe('');
    expect(screen.getByRole('combobox', { name: /Job title/ }).textContent).toContain('Teacher');
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(`/en/recruitment/applications/${application().id}`);
  });

  it('E13 — the job’s other stages are in “Also teaches in”, by name, and can be removed before saving (owner, 2026-12-05)', () => {
    renderForm(draft({ otherStages: [{ id: 's-kg', nameEn: 'KG', nameAr: 'رياض الأطفال' }, { id: 's-prep', nameEn: 'Preparatory', nameAr: 'الإعدادية' }] }));
    const tags = screen.getByTestId('other-stages');
    expect(within(tags).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['KG', 'Preparatory']);
    fireEvent.click(within(tags).getByRole('button', { name: 'Remove KG' }));
    expect(within(screen.getByTestId('other-stages')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Preparatory']);
  });

  it('in Arabic: the page, its note and the pickers in Arabic', () => {
    renderForm(draft(), 'ar');
    expect(screen.getByRole('heading', { level: 1, name: 'إنشاء ملف الموظف' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /المرحلة الأساسية/ }).textContent).toContain('الابتدائي');
    expect(screen.getByText('لا يكون في المستقبل. من يبدأ لاحقًا يُنشأ ملفه في يوم عمله الأول أو بعده.')).toBeTruthy();
  });
});
