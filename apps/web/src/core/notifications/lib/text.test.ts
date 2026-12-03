import type { NotificationItem, NotificationItemEntry, NotificationResolved } from '@school-erp/shared';
import { describe, expect, it } from 'vitest';
import { createTranslator, getBaseMessages, hasMessage, mergeMessages, type Locale } from '@/shared/lib/i18n';
import { notificationMessages } from '../messages';
import { badgeText, groupItemText, linkHref, notificationText, resolvedText, whenText } from './text';

const NOW = '2026-11-18T10:00:00.000Z'; // 12:00 in Cairo

function deps(locale: Locale) {
  const messages = mergeMessages(getBaseMessages(locale), notificationMessages(locale));
  return { t: createTranslator(messages, locale), has: (k: string) => hasMessage(messages, k), locale, now: NOW };
}

const omar = { en: 'Omar Khalil', ar: 'عمر خليل' };
const salma = { en: 'Salma Nabil', ar: 'سلمى نبيل' };
const amr = { en: 'Amr Fawzy', ar: 'عمرو فوزي' };
const late = { en: 'Late to class', ar: 'التأخر عن الحصة' };

function entry(params: Record<string, unknown>, id = 'i1'): NotificationItemEntry {
  return { id, params, link: { screen: 'penalties', query: { penalty: id } }, resolved: null };
}

function notification(type: string, items: NotificationItemEntry[], extra: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'n1',
    type,
    module: 'hr',
    category: 'approval',
    params: { ...(items[0]?.params ?? {}), count: items.length },
    link: items.length === 1 ? (items[0]?.link ?? null) : null,
    items,
    openCount: items.length,
    createdAt: NOW,
    updatedAt: NOW,
    readAt: null,
    resolved: null,
    ...extra,
  };
}

describe('notification sentences (N3, N17)', () => {
  it('a single penalty reads as itself, in either language', () => {
    const n = notification('hr.penalty.awaiting_approval', [entry({ employee: omar, violation: late, level: 2 })]);
    expect(notificationText(n, deps('en'))).toEqual({
      title: 'Penalty waiting for your approval',
      body: 'Omar Khalil · Late to class, level 2',
    });
    expect(notificationText(n, deps('ar'))).toEqual({
      title: 'جزاء في انتظار اعتمادك',
      body: 'عمر خليل · التأخر عن الحصة، المرة 2',
    });
  });

  it('returned by Accounting: the typed reason is isolated (FSI … PDI), so a Latin reason sits whole in Arabic', () => {
    const n = notification('hr.payroll.returned_by_accounting', [
      entry({ month: '2026-11', reason: 'A lateness entry for EMP-0012 is missing.' }),
    ]);
    expect(notificationText(n, deps('en'))).toEqual({
      title: 'November 2026 payroll was returned by Accounting',
      body: 'Reason: ⁨A lateness entry for EMP-0012 is missing.⁩',
    });
    expect(notificationText(n, deps('ar'))).toEqual({
      title: 'أعادت الحسابات رواتب نوفمبر 2026',
      body: 'السبب: ⁨A lateness entry for EMP-0012 is missing.⁩',
    });
  });

  it('G-16 — a job closed at its deadline says how many are still in progress; with none, the title alone', () => {
    const maths = { en: 'Maths teacher', ar: 'معلم رياضيات' };
    const withFour = notification('recruitment.job.closed_at_deadline', [entry({ job: maths, count: 4 })]);
    const en = notificationText(withFour, deps('en'));
    expect(en.title).toContain('Maths teacher');
    expect(en.body).toBe('4 applications still in progress');
    expect(notificationText(withFour, deps('ar')).body).toBe('4 طلبات ما زالت قيد المراجعة');
    const none = notification('recruitment.job.closed_at_deadline', [entry({ job: maths, count: 0 })]);
    expect(notificationText(none, deps('en')).body).toBeNull();
    expect(notificationText(none, deps('ar')).body).toBeNull();
  });

  it('three penalties read as their group with the first names and "and 1 more"', () => {
    const items = [omar, salma, amr].map((employee, i) => entry({ employee, violation: late, level: 1 }, `i${i}`));
    const n = notification('hr.penalty.awaiting_approval', items);
    expect(notificationText(n, deps('en'))).toEqual({
      title: '3 penalties waiting for your approval',
      body: 'Omar Khalil, Salma Nabil and 1 more',
    });
    expect(notificationText(n, deps('ar'))).toEqual({
      title: '3 جزاءات في انتظار اعتمادك',
      body: 'عمر خليل، سلمى نبيل وواحد آخر',
    });
    expect(groupItemText(n.type, items[1]!, deps('en'))).toEqual({ main: 'Salma Nabil', detail: 'Late to class, level 1' });
  });

  it('payroll ready: the employees in the right plural, the net with its label only when sent (salary-blind readers)', () => {
    const run = (params: Record<string, unknown>) => notification('hr.payroll.ready_to_approve', [entry(params)]);
    // The single item's own count (38 employees), not the group's 1.
    expect(notificationText(run({ month: '2026-11', count: 38, net: 41_256_000 }), deps('en'))).toEqual({
      title: 'November 2026 payroll is ready to approve',
      body: '38 employees, net EGP\u00a0412,560.00',
    });
    expect(notificationText(run({ month: '2026-11', count: 38, net: 41_256_000 }), deps('ar')).body).toBe(
      '38 موظفًا، الصافي 412,560.00\u00a0ج.م',
    );
    expect(notificationText(run({ month: '2026-11', count: 1 }), deps('ar')).body).toBe('موظف واحد');
    expect(notificationText(run({ month: '2026-11', count: 2 }), deps('ar')).body).toBe('موظفان');
  });

  it('contracts: "in 7 days" counted from the school’s today; a group all on one date says so', () => {
    const one = notification('hr.contract.ending_soon', [entry({ employee: omar, date: '2026-11-25', days: 30 })]);
    expect(notificationText(one, deps('en'))).toEqual({ title: "Omar Khalil's contract ends 25 November 2026", body: 'in 7 days' });
    expect(notificationText(one, deps('ar')).body).toBe('بعد 7 أيام');
    const group = notification(
      'hr.contract.ending_soon',
      [omar, salma].map((employee, i) => entry({ employee, date: '2026-12-31', days: 30 }, `c${i}`)),
    );
    expect(notificationText(group, deps('en'))).toEqual({ title: '2 contracts end within 30 days', body: 'All on 31 December 2026' });
    expect(notificationText(group, deps('ar')).title).toBe('ينتهي عقدان خلال 30 يومًا');
  });

  it('the renewal season (spec 2026-11-24): the season as 2026/27, counts in plural forms, dates in words', () => {
    const due = notification('hr.contract.renewals_due', [entry({ season: '2026/27', count: 15 })]);
    expect(notificationText(due, deps('en'))).toEqual({
      title: 'Renewal decisions due for 2026/27',
      body: '15 contracts have no decision yet',
    });
    expect(notificationText(notification('hr.contract.renewals_due', [entry({ season: '2026/27', count: 1 })]), deps('en')).body).toBe(
      '1 contract has no decision yet',
    );
    expect(notificationText(due, deps('ar')).title).toContain('2026/27');

    const opens = notification('hr.contract.notice_window_opens', [entry({ season: '2026/27', date: '2027-04-30' })]);
    expect(notificationText(opens, deps('en'))).toEqual({
      title: 'The non-renewal window for 2026/27 is open',
      body: 'Employees can hand in their notice until 30 April 2027.',
    });
    const closing = notification('hr.contract.notice_window_closing', [entry({ season: '2026/27', date: '2027-04-30' })]);
    expect(notificationText(closing, deps('en')).title).toBe('The non-renewal window for 2026/27 closes 30 April 2027');

    const waiting = notification('hr.contract.early_termination_waiting', [entry({ employee: omar, date: '2026-11-12' })]);
    expect(notificationText(waiting, deps('en'))).toEqual({
      title: 'Early termination request from Omar Khalil',
      body: 'Requested 12 November 2026',
    });
    expect(notificationText(waiting, deps('ar')).title).toContain('عمر خليل');
    const two = notification(
      'hr.contract.early_termination_waiting',
      [omar, salma].map((employee, i) => entry({ employee, date: '2026-11-1' + i }, `e${i}`)),
    );
    expect(notificationText(two, deps('en')).title).toBe('2 early termination requests waiting');
  });

  it('a type the screen does not know still reads (as "Notifications"), never a raw key', () => {
    expect(notificationText(notification('fees.invoice.overdue', [entry({})]), deps('en')).title).toBe('Notifications');
  });

  it('resolved: "Approved by …" for one item; a group by one person reads the same, else "All done"', () => {
    const resolved = { at: NOW, by: { en: 'Laila Hassan', ar: 'ليلى حسن' }, resolution: 'approved' as const };
    expect(resolvedText(resolved, deps('en'))).toBe('Approved by Laila Hassan');
    expect(resolvedText(resolved, deps('ar'))).toBe('اعتمده ليلى حسن');
    expect(resolvedText({ ...resolved, resolution: 'cancelled' }, deps('en'))).toBe('Cancelled by Laila Hassan');
    const items = (ends: NotificationResolved[]) => ends.map((r, i) => ({ ...entry({ employee: omar }, `i${i}`), resolved: r }));
    const byLaila = items([resolved, resolved, resolved]);
    expect(resolvedText(resolved, deps('en'), byLaila)).toBe('Approved by Laila Hassan');
    expect(resolvedText(resolved, deps('ar'), byLaila)).toBe('اعتمدها ليلى حسن');
    const cancelled = { ...resolved, resolution: 'cancelled' as const };
    expect(resolvedText(cancelled, deps('ar'), items([cancelled, cancelled]))).toBe('ألغاها ليلى حسن');
    // Two people, or two ways (one approved, one cancelled), or reminders done by themselves.
    const sara = { ...resolved, by: { en: 'Sara Adel', ar: 'سارة عادل' } };
    expect(resolvedText(resolved, deps('en'), items([resolved, sara]))).toBe('All done');
    expect(resolvedText(resolved, deps('en'), items([resolved, cancelled]))).toBe('All done');
    const done = { at: NOW, by: null, resolution: 'done' as const };
    expect(resolvedText(done, deps('ar'), items([done, done]))).toBe('تم الكل');
  });
});

describe('a group counts what still waits (N17, N10)', () => {
  const approved = { at: NOW, by: { en: 'Laila Hassan', ar: 'ليلى حسن' }, resolution: 'approved' as const };
  const penalties = (handled: number) => {
    const items = [omar, salma, amr].map((employee, i) => ({
      ...entry({ employee, violation: late, level: 1 }, `i${i}`),
      resolved: i < handled ? approved : null,
    }));
    return notification('hr.penalty.awaiting_approval', items, {
      openCount: 3 - handled,
      resolved: handled === 3 ? approved : null,
    });
  };

  it('one of three approved → "2 penalties waiting…", naming the two still waiting', () => {
    expect(notificationText(penalties(1), deps('en'))).toEqual({
      title: '2 penalties waiting for your approval',
      body: 'Salma Nabil, Amr Fawzy',
    });
    expect(notificationText(penalties(1), deps('ar')).title).toBe('جزاءان في انتظار اعتمادك');
  });

  it('two of three approved → "1 penalty waiting…" / "جزاء واحد…"', () => {
    expect(notificationText(penalties(2), deps('en')).title).toBe('1 penalty waiting for your approval');
    expect(notificationText(penalties(2), deps('ar')).title).toBe('جزاء واحد في انتظار اعتمادك');
  });

  it('all handled → "3 penalties — all handled", with every name', () => {
    expect(notificationText(penalties(3), deps('en'))).toEqual({
      title: '3 penalties — all handled',
      body: 'Omar Khalil, Salma Nabil and 1 more',
    });
    expect(notificationText(penalties(3), deps('ar')).title).toBe('3 جزاءات — تمت معالجتها كلها');
  });

  it('Arabic plural forms of a handled group', () => {
    const many = (count: number) =>
      notification(
        'hr.contract.ending_soon',
        Array.from({ length: count }, (_, i) => ({ ...entry({ employee: omar, date: '2026-12-31' }, `c${i}`), resolved: approved })),
        { openCount: 0, resolved: approved },
      );
    expect(notificationText(many(2), deps('ar')).title).toBe('عقدان — تمت معالجتهما');
    expect(notificationText(many(11), deps('ar')).title).toBe('11 عقدًا — تمت معالجتها كلها');
    expect(notificationText(many(2), deps('en')).title).toBe('2 contracts — all handled');
  });
});

describe('when it happened (school time)', () => {
  it.each([
    ['2026-11-18T09:57:00.000Z', '3 min ago', 'منذ 3 دقائق'],
    ['2026-11-18T08:58:00.000Z', '1 h ago', 'منذ ساعة'],
    ['2026-11-18T05:00:00.000Z', '5 h ago', 'منذ 5 ساعات'],
    ['2026-11-18T03:00:00.000Z', 'Today, 5:00\u00a0AM', 'اليوم، 5:00\u00a0ص'],
    ['2026-11-17T05:00:00.000Z', 'Yesterday, 7:00\u00a0AM', 'أمس، 7:00\u00a0ص'],
    ['2026-11-16T08:42:00.000Z', '16 Nov, 10:42\u00a0AM', '16 نوفمبر، 10:42\u00a0ص'],
    ['2026-11-16T14:07:00.000Z', '16 Nov, 4:07\u00a0PM', '16 نوفمبر، 4:07\u00a0م'],
  ])('%s → %s', (at, en, ar) => {
    expect(whenText(at, NOW, deps('en'))).toBe(en);
    expect(whenText(at, NOW, deps('ar'))).toBe(ar);
  });
});

describe('links and the badge', () => {
  it('builds the page a link opens, in the screen’s language', () => {
    expect(linkHref({ screen: 'penalties', query: { penalty: 'p-1' } }, 'en')).toBe('/en/penalties?penalty=p-1');
    expect(linkHref({ screen: 'payrollRun', recordId: 'r-1' }, 'ar')).toBe('/ar/payroll/r-1');
    expect(linkHref({ screen: 'lateness', query: { month: '2026-11' } }, 'en')).toBe('/en/lateness?month=2026-11');
    // A record screen without its record, or a screen that doesn't exist, opens nothing.
    expect(linkHref({ screen: 'employee' }, 'en')).toBeNull();
    expect(linkHref({ screen: 'nowhere' as never }, 'en')).toBeNull();
    expect(linkHref(null, 'en')).toBeNull();
  });

  it('shows the real number up to 99, then 99+', () => {
    expect([0, 7, 99, 100, 1284].map((n) => badgeText(n, 99))).toEqual(['0', '7', '99', '99+', '99+']);
  });
});
