import { SCREENS } from '@school-erp/shared';
import ar from '@school-erp/shared/locales/ar/recruitment.json';
import arErrors from '@school-erp/shared/locales/ar/errors.json';
import en from '@school-erp/shared/locales/en/recruitment.json';
import enErrors from '@school-erp/shared/locales/en/errors.json';
import { describe, expect, it } from 'vitest';
import { createTranslator, hasMessage, type Locale, type MessageTree } from '@/shared/lib/i18n';
import { applicationErrorText, CREATE_EMPLOYEE_KEYS, employeeLabel, employeeOf } from './application-text';

/* Hired → employee's words and rules (plan T12): who may create, how an employee is named, the stale "already linked". */

const i18n = (locale: Locale) => {
  const messages = (locale === 'ar' ? { recruitment: ar, errors: arErrors } : { recruitment: en, errors: enErrors }) as unknown as MessageTree;
  return { t: createTranslator(messages, locale), has: (key: string) => hasMessage(messages, key), locale };
};

const MONA = { id: 'e-1', code: 'EMP-0123', nameEn: 'Mona Ahmed', nameAr: 'منى أحمد', status: 'INACTIVE' };

describe('Hired → employee — words and rules', () => {
  it('the button and the form’s route ask for the same keys (the salary key standing for "every salary", R7)', () => {
    expect(SCREENS.recruitmentApplicationEmployee.anyOf).toEqual([[...CREATE_EMPLOYEE_KEYS]]);
  });

  it('an employee reads "EMP-0123 · name" in the page’s language', () => {
    expect(employeeLabel(MONA, 'en')).toBe('EMP-0123 · Mona Ahmed');
    expect(employeeLabel(MONA, 'ar')).toBe('EMP-0123 · منى أحمد');
  });

  it('a 409’s data.employee is read, anything else is null', () => {
    expect(employeeOf({ employee: MONA })).toEqual({ ...MONA, status: 'INACTIVE' });
    expect(employeeOf({ employee: { id: 'x' } })).toBeNull();
    expect(employeeOf(undefined)).toBeNull();
    expect(employeeOf(['APP-0001'])).toBeNull();
  });

  it('APPLICATION_ALREADY_LINKED with the employee says who; without it, the generic stale line and the code’s message', () => {
    expect(applicationErrorText({ error: 'APPLICATION_ALREADY_LINKED', data: { employee: MONA } }, i18n('en'))).toBe(
      'This application is already linked to EMP-0123 · Mona Ahmed — it was done after you opened this page. Reload to see it.',
    );
    expect(applicationErrorText({ error: 'APPLICATION_ALREADY_LINKED', data: { employee: MONA } }, i18n('ar'))).toContain('EMP-0123 · منى أحمد');
    expect(applicationErrorText({ error: 'APPLICATION_ALREADY_LINKED' }, i18n('en'))).toBe(
      'This application changed since you opened it. An employee record was already created from this application.',
    );
  });
});
