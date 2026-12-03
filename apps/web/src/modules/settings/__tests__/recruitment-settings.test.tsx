// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_PRIVACY_NOTICE, type RecruitmentSettings } from '@school-erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ GET_RECRUITMENT_SETTINGS: vi.fn(), UPDATE_RECRUITMENT_SETTINGS: vi.fn() }));
vi.mock('../apis', () => api);
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

import { recruitmentChanges, RecruitmentSection } from '../components/recruitment-section';
import { sessionWithout } from '@/test/render';
import { ok, renderSettings } from './helpers';

const SETTINGS: RecruitmentSettings = {
  privacyNoticeEn: DEFAULT_PRIVACY_NOTICE.en,
  privacyNoticeAr: DEFAULT_PRIVACY_NOTICE.ar,
  privacyNoticeVersion: 3,
  careersIntroEn: '',
  careersIntroAr: '',
  retentionMonths: 6,
  captchaEnabled: false,
  perIpPerHour: 60,
  perIpEmailPerHour: 3,
};

/** The loaded form (the skeleton shows the same cards, so wait for the busy mask to go). */
async function loaded(title = 'Privacy notice') {
  await screen.findAllByText(title);
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
}

const field = (name: RegExp) => screen.getByRole('textbox', { name }) as HTMLInputElement | HTMLTextAreaElement;
const versionLine = () => screen.getByTestId('notice-version').textContent ?? '';

describe('Settings → Recruitment (§12, plan T13)', () => {
  beforeEach(() => {
    api.GET_RECRUITMENT_SETTINGS.mockImplementation(() => ok(SETTINGS));
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the notice, intro, retention months, limits and CAPTCHA switch, editable, with the current version', async () => {
    renderSettings(<RecruitmentSection />);
    await loaded();
    expect((field(/Notice in English/) as HTMLTextAreaElement).value).toBe(DEFAULT_PRIVACY_NOTICE.en);
    expect((field(/Notice in Arabic/) as HTMLTextAreaElement).value).toBe(DEFAULT_PRIVACY_NOTICE.ar);
    expect(field(/Months to keep/).value).toBe('6');
    expect(field(/one internet address$/).value).toBe('60');
    expect(field(/same email/).value).toBe('3');
    for (const name of [/Notice in English/, /Intro in Arabic/, /Months to keep/, /same email/]) {
      expect(field(name)).toHaveProperty('disabled', false);
    }
    expect(screen.getByRole('switch', { name: /anti-robot check/ })).toHaveProperty('disabled', false);
    expect(versionLine()).toBe('Saving a changed notice makes a new version (now version 3).');
    expect(screen.getByText(/Write \{retentionMonths\} where the number of months should appear/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('without recruitment.settings.edit the section is read-only: every field disabled, no Save bar', async () => {
    renderSettings(<RecruitmentSection />, 'en', sessionWithout('recruitment.settings.edit'));
    await loaded();
    for (const name of [/Notice in English/, /Notice in Arabic/, /Intro in English/, /Intro in Arabic/, /Months to keep/, /one internet address$/, /same email/]) {
      expect(field(name)).toHaveProperty('disabled', true);
    }
    expect(screen.getByRole('switch', { name: /anti-robot check/ })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    expect(versionLine()).toBe('Applicants agree to version 3 of this notice.');
  });

  it('a notice change says saving makes the next version; saving sends only the notice and shows the saved version', async () => {
    const user = userEvent.setup();
    api.UPDATE_RECRUITMENT_SETTINGS.mockImplementation((body: Partial<RecruitmentSettings>) =>
      ok({ ...SETTINGS, ...body, privacyNoticeVersion: 4 }),
    );
    renderSettings(<RecruitmentSection />);
    await loaded();
    await user.type(field(/Notice in English/), ' Contact HR.');
    expect(versionLine()).toBe('Saving makes version 4: anyone filling the form at that moment is asked to agree again.');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.UPDATE_RECRUITMENT_SETTINGS).toHaveBeenCalledTimes(1));
    expect(api.UPDATE_RECRUITMENT_SETTINGS).toHaveBeenCalledWith({ privacyNoticeEn: `${DEFAULT_PRIVACY_NOTICE.en} Contact HR.` });
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(versionLine()).toBe('Saved as version 4.');
  });

  it('a retention change also says it makes a new version (G-13); an intro change does not', async () => {
    const user = userEvent.setup();
    renderSettings(<RecruitmentSection />);
    await loaded();
    await user.type(field(/Intro in English/), 'Join us.');
    expect(versionLine()).toBe('Saving a changed notice makes a new version (now version 3).');
    const months = field(/Months to keep/);
    await user.clear(months);
    await user.type(months, '3');
    expect(versionLine()).toMatch(/^Saving makes version 4/);
  });

  it('retention months: 0 and 37 are refused with the API’s range, 1 and 36 are accepted', async () => {
    const user = userEvent.setup();
    renderSettings(<RecruitmentSection />);
    await loaded();
    const months = field(/Months to keep/);
    const save = () => screen.getByRole('button', { name: 'Save' });
    for (const bad of ['0', '37']) {
      await user.clear(months);
      await user.type(months, bad);
      expect(await screen.findByText('Enter whole months from 1 to 36.')).toBeTruthy();
      expect(save()).toHaveProperty('disabled', true);
    }
    for (const good of ['1', '36']) {
      await user.clear(months);
      await user.type(months, good);
      await waitFor(() => expect(screen.queryByText('Enter whole months from 1 to 36.')).toBeNull());
      expect(save()).toHaveProperty('disabled', false);
    }
  });

  it('an empty notice and out-of-range limits show their messages and block saving', async () => {
    const user = userEvent.setup();
    renderSettings(<RecruitmentSection />);
    await loaded();
    await user.clear(field(/Notice in Arabic/));
    expect(await screen.findByText('Enter the notice.')).toBeTruthy();
    const perIp = field(/one internet address$/);
    await user.clear(perIp);
    await user.type(perIp, '5');
    expect(await screen.findByText('Enter a whole number from 10 to 1,000.')).toBeTruthy();
    const perEmail = field(/same email/);
    await user.clear(perEmail);
    await user.type(perEmail, '21');
    expect(await screen.findByText('Enter a whole number from 1 to 20.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('a save that changes nothing (only spaces added) sends nothing', async () => {
    const user = userEvent.setup();
    renderSettings(<RecruitmentSection />);
    await loaded();
    await user.type(field(/Intro in English/), '   ');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(api.UPDATE_RECRUITMENT_SETTINGS).not.toHaveBeenCalled();
    expect(versionLine()).toBe('Saving a changed notice makes a new version (now version 3).');
  });

  it('a refused save keeps the edits on screen and the version unchanged', async () => {
    const user = userEvent.setup();
    api.UPDATE_RECRUITMENT_SETTINGS.mockImplementation(() =>
      Promise.resolve({ success: false as const, status: 409, error: 'CONFLICT', message: 'x' }),
    );
    renderSettings(<RecruitmentSection />);
    await loaded();
    await user.type(field(/Intro in English/), 'Join us.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.UPDATE_RECRUITMENT_SETTINGS).toHaveBeenCalledTimes(1));
    expect((field(/Intro in English/) as HTMLTextAreaElement).value).toBe('Join us.');
    expect(screen.queryByText('Saved.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
  });

  it('lowering the retention months asks first: Cancel sends nothing, confirming sends the new months', async () => {
    const user = userEvent.setup();
    api.UPDATE_RECRUITMENT_SETTINGS.mockImplementation((body: Partial<RecruitmentSettings>) =>
      ok({ ...SETTINGS, ...body, privacyNoticeVersion: 4 }),
    );
    renderSettings(<RecruitmentSection />);
    await loaded();
    const months = field(/Months to keep/);
    await user.clear(months);
    await user.type(months, '3');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(
      "Rejected and withdrawn applications older than 3 months, and their CVs, will be deleted for good at tonight's 3:15 AM run. This can't be undone.",
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/older than 3 months/)).toBeNull());
    expect(api.UPDATE_RECRUITMENT_SETTINGS).not.toHaveBeenCalled();
    expect(field(/Months to keep/).value).toBe('3');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Lower and save' }));
    await waitFor(() => expect(api.UPDATE_RECRUITMENT_SETTINGS).toHaveBeenCalledTimes(1));
    expect(api.UPDATE_RECRUITMENT_SETTINGS).toHaveBeenCalledWith({ retentionMonths: 3 });
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(versionLine()).toBe('Saved as version 4.');
  });

  it('raising the retention months saves without asking', async () => {
    const user = userEvent.setup();
    api.UPDATE_RECRUITMENT_SETTINGS.mockImplementation((body: Partial<RecruitmentSettings>) =>
      ok({ ...SETTINGS, ...body, privacyNoticeVersion: 4 }),
    );
    renderSettings(<RecruitmentSection />);
    await loaded();
    const months = field(/Months to keep/);
    await user.clear(months);
    await user.type(months, '12');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.UPDATE_RECRUITMENT_SETTINGS).toHaveBeenCalledWith({ retentionMonths: 12 }));
    expect(screen.queryByRole('button', { name: 'Lower and save' })).toBeNull();
  });

  it('the hint says lowering the months deletes older applications at tonight’s 3:15 AM run', async () => {
    renderSettings(<RecruitmentSection />);
    await loaded();
    expect(screen.getByText(/Lowering it deletes, for good, rejected and withdrawn applications .* at tonight's 3:15 AM run\./)).toBeTruthy();
  });

  it('"Saved as version N" shows only after a notice or retention change, not after an intro change', async () => {
    const user = userEvent.setup();
    // Even if the answer carried a higher version (someone else's save), an intro save doesn't claim it.
    api.UPDATE_RECRUITMENT_SETTINGS.mockImplementation((body: Partial<RecruitmentSettings>) =>
      ok({ ...SETTINGS, ...body, privacyNoticeVersion: 4 }),
    );
    renderSettings(<RecruitmentSection />);
    await loaded();
    await user.type(field(/Intro in English/), 'Join us.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(versionLine()).toBe('Saving a changed notice makes a new version (now version 4).');
  });

  it('Arabic: the labels, the version line and the range message in Arabic', async () => {
    const user = userEvent.setup();
    renderSettings(<RecruitmentSection />, 'ar');
    await loaded('إشعار الخصوصية');
    expect(versionLine()).toBe('حفظ إشعار معدَّل يُنشئ إصدارًا جديدًا (الإصدار الحالي 3).');
    const months = field(/عدد أشهر حفظ الطلبات/);
    await user.clear(months);
    await user.type(months, '40');
    expect(await screen.findByText('أدخل عددًا صحيحًا من الأشهر من 1 إلى 36.')).toBeTruthy();
  });
});

describe('recruitmentChanges', () => {
  it('returns only what differs from the saved settings, texts trimmed as the API compares them', () => {
    expect(recruitmentChanges({ ...SETTINGS, careersIntroEn: '  ' }, SETTINGS)).toEqual({});
    // A stored notice ending in a newline, untouched on screen, is no change (no false new version).
    const stored = { ...SETTINGS, privacyNoticeEn: 'text\n' };
    expect(recruitmentChanges({ ...stored }, stored)).toEqual({});
    expect(recruitmentChanges({ ...stored, privacyNoticeEn: 'text' }, stored)).toEqual({});
    expect(recruitmentChanges({ ...SETTINGS, careersIntroAr: ' مرحبًا ', captchaEnabled: true }, SETTINGS)).toEqual({
      careersIntroAr: 'مرحبًا',
      captchaEnabled: true,
    });
  });
});
