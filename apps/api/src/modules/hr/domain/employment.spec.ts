import {
  inPayrollMonth,
  lastWorkingDayValid,
  latenessEnterable,
  leftOnShown,
  monthDays,
  recordableOn,
  type EmploymentDays,
} from './index';

const APRIL = '2027-04';
const MAY = '2027-05';
const JUNE = '2027-06';
const OLD_HIRE = '2020-09-01';

const active = (hireDate = OLD_HIRE): EmploymentDays => ({ hireDate, active: true, deactivatedOn: null });
const left = (deactivatedOn: string | null, hireDate = OLD_HIRE): EmploymentDays => ({
  hireDate,
  active: false,
  deactivatedOn,
});

describe('monthDays', () => {
  it.each([
    ['2027-05', '2027-05-01', '2027-05-31'],
    ['2027-04', '2027-04-01', '2027-04-30'],
    ['2027-02', '2027-02-01', '2027-02-28'],
    ['2028-02', '2028-02-01', '2028-02-29'],
    ['2027-12', '2027-12-01', '2027-12-31'],
  ])('%s → %s to %s', (month, first, last) => {
    expect(monthDays(month)).toEqual({ first, last });
  });
});

describe('inPayrollMonth (§6, B2: active on any day of the month)', () => {
  it('active employee hired long before → in the month', () => {
    expect(inPayrollMonth(active(), MAY)).toBe(true);
  });

  // Blind scenarios (2027), the pure rule of each.
  it('includes_employee_deactivated_mid_month_when_run_created_after_month_end (scenario 1)', () => {
    expect(inPayrollMonth(left('2027-05-20'), MAY)).toBe(true);
  });

  it('next_month_run_excludes_previous_month_leaver (scenario 4)', () => {
    expect(inPayrollMonth(left('2027-05-20'), JUNE)).toBe(false);
  });

  it('excludes_employee_deactivated_on_day_before_month_start (scenario 5)', () => {
    expect(inPayrollMonth(left('2027-04-30'), MAY)).toBe(false);
    expect(inPayrollMonth(left('2027-04-30'), APRIL)).toBe(true);
  });

  it('includes_employee_deactivated_on_first_day_of_month (scenario 6)', () => {
    expect(inPayrollMonth(left('2027-05-01'), MAY)).toBe(true);
    expect(inPayrollMonth(left('2027-05-01'), JUNE)).toBe(false);
  });

  it('includes_employee_deactivated_on_last_day_of_month_and_not_next_month (scenario 7)', () => {
    expect(inPayrollMonth(left('2027-05-31'), MAY)).toBe(true);
    expect(inPayrollMonth(left('2027-05-31'), JUNE)).toBe(false);
  });

  it('employee_deactivated_on_first_of_next_month_is_paid_both_months (scenario 8)', () => {
    expect(inPayrollMonth(left('2027-06-01'), MAY)).toBe(true);
    expect(inPayrollMonth(left('2027-06-01'), JUNE)).toBe(true);
  });

  it('recalculate_adds_employee_hired_mid_month (scenario 9)', () => {
    expect(inPayrollMonth(active('2027-05-17'), MAY)).toBe(true);
    expect(inPayrollMonth(active('2027-05-17'), APRIL)).toBe(false);
  });

  it('includes_employee_hired_on_last_day_of_month (scenario 10)', () => {
    expect(inPayrollMonth(active('2027-05-31'), MAY)).toBe(true);
  });

  it('excludes_employee_hired_on_first_day_of_next_month (scenario 11)', () => {
    expect(inPayrollMonth(active('2027-06-01'), MAY)).toBe(false);
    expect(inPayrollMonth(active('2027-06-01'), JUNE)).toBe(true);
  });

  it('deactivated_then_reactivated_is_included_in_both_months (scenario 17)', () => {
    // While away (left 10 May, not yet back), May still has them — "active now only" would drop them.
    expect(inPayrollMonth(left('2027-05-10'), MAY)).toBe(true);
    expect(inPayrollMonth(left('2027-05-10'), JUNE)).toBe(false);
    // Reactivated 3 June: the day is cleared, so in May and June alike.
    expect(inPayrollMonth(active(), MAY)).toBe(true);
    expect(inPayrollMonth(active(), JUNE)).toBe(true);
  });

  it('approved_run_never_changes_after_reactivation_or_record_edits, variant: May still a draft → reactivated April leaver is included (scenario 18, accepted edge, gap 2)', () => {
    expect(inPayrollMonth(left('2027-04-20'), MAY)).toBe(false); // before the reactivation
    expect(inPayrollMonth(active(), MAY)).toBe(true); // after it: the gap isn't known (GUESS)
  });

  // The brief's walk-through boundaries.
  it('deactivated 2 June (contract ended 31 May) → in May and, by the rule, in June too (active on 1 June)', () => {
    expect(inPayrollMonth(left('2027-06-02'), MAY)).toBe(true);
    expect(inPayrollMonth(left('2027-06-02'), JUNE)).toBe(true);
    expect(inPayrollMonth(left('2027-06-02'), '2027-07')).toBe(false);
  });

  it('hired 15 May → in May, not in April', () => {
    expect(inPayrollMonth(active('2027-05-15'), MAY)).toBe(true);
    expect(inPayrollMonth(active('2027-05-15'), APRIL)).toBe(false);
  });

  it('hired 10 May and deactivated 20 May → in May', () => {
    expect(inPayrollMonth(left('2027-05-20', '2027-05-10'), MAY)).toBe(true);
  });

  it('hired after the month, already deactivated → not in the month', () => {
    expect(inPayrollMonth(left('2027-07-10', '2027-06-15'), MAY)).toBe(false);
  });

  it('inactive with no deactivation day (deactivated before the day was kept) → not in the month', () => {
    expect(inPayrollMonth(left(null), MAY)).toBe(false);
  });

  it('February of a leap year: deactivated 29 Feb → in February, not in March', () => {
    expect(inPayrollMonth(left('2028-02-29'), '2028-02')).toBe(true);
    expect(inPayrollMonth(left('2028-02-29'), '2028-03')).toBe(false);
  });
});

describe('recordableOn (gap 3: a leaver’s penalty dated on or before the deactivation day)', () => {
  it('active employee → any date', () => {
    expect(recordableOn(active(), '2027-05-12')).toBe(true);
  });

  it('leaver: dated before the deactivation day → allowed', () => {
    expect(recordableOn(left('2027-05-25'), '2027-05-12')).toBe(true);
  });

  it('leaver: dated on the deactivation day → allowed', () => {
    expect(recordableOn(left('2027-05-25'), '2027-05-25')).toBe(true);
  });

  it('leaver: dated after the deactivation day → refused', () => {
    expect(recordableOn(left('2027-05-25'), '2027-05-26')).toBe(false);
  });

  it('inactive with no deactivation day → refused', () => {
    expect(recordableOn(left(null), '2020-01-01')).toBe(false);
  });
});

describe('latenessEnterable (gap 3: a leaver’s lateness for a month whose run they are in)', () => {
  it('active employee → any month', () => {
    expect(latenessEnterable(active(), MAY)).toBe(true);
  });

  it('leaver lateness in last month (scenario 15 variant: entered after deactivation) → allowed', () => {
    expect(latenessEnterable(left('2027-05-20'), MAY)).toBe(true);
  });

  it('leaver: the month after they left → refused', () => {
    expect(latenessEnterable(left('2027-05-20'), JUNE)).toBe(false);
  });

  it('leaver deactivated 30 April: May → refused', () => {
    expect(latenessEnterable(left('2027-04-30'), MAY)).toBe(false);
  });
});

describe('lastWorkingDayValid (§3: deactivation takes the last working day)', () => {
  const limits = { hireDate: '2020-09-01', today: '2027-06-02' };

  it('contract ended 31 May, deactivated on 2 June with last day 31 May → allowed', () => {
    expect(lastWorkingDayValid('2027-05-31', limits)).toBe(true);
  });

  it('today (the default) → allowed', () => {
    expect(lastWorkingDayValid('2027-06-02', limits)).toBe(true);
  });

  it('after today → refused', () => {
    expect(lastWorkingDayValid('2027-06-03', limits)).toBe(false);
  });

  it('the hire date itself → allowed; the day before it → refused', () => {
    expect(lastWorkingDayValid('2020-09-01', limits)).toBe(true);
    expect(lastWorkingDayValid('2020-08-31', limits)).toBe(false);
  });
});

describe('leftOnShown (§6: a run says "Left" only when they left by its month’s end)', () => {
  it('left 20 May → shown on May’s run', () => {
    expect(leftOnShown('2027-05-20', MAY)).toBe(true);
  });

  it('left 31 May → shown on May’s run (the last day counts)', () => {
    expect(leftOnShown('2027-05-31', MAY)).toBe(true);
  });

  it('left 1 June → not shown on May’s run (still working all of May)', () => {
    expect(leftOnShown('2027-06-01', MAY)).toBe(false);
  });

  it('an old run of someone who left years later → not shown', () => {
    expect(leftOnShown('2031-03-15', APRIL)).toBe(false);
  });
});
