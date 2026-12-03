'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  RECRUITMENT_LIMITS,
  RETENTION_MONTHS_SLOT,
  SETTING_DEFAULTS,
  type RecruitmentSettings,
  type RecruitmentSettingsInput,
} from '@school-erp/shared';
import { useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Can, useCan } from '@/core/auth';
import { callApi } from '@/lib/callApi';
import { NumberField, SwitchField, TextareaField } from '@/shared/components/form/fields';
import { Form } from '@/shared/components/form/form';
import { ErrorState } from '@/shared/components/layout/empty-state';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { InfoIcon } from '@/shared/components/ui/icons';
import { SkeletonMask } from '@/shared/components/ui/skeleton';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { GET_RECRUITMENT_SETTINGS, UPDATE_RECRUITMENT_SETTINGS } from '../apis';
import { useReportDirty } from '../hooks/unsaved-changes';
import { useResource } from '../hooks/use-resource';
import { recruitmentSettingsFormSchema, type RecruitmentSettingsFormValues } from '../schemas';
import { SaveBar, SectionPanel } from './section-panel';

/** The §7 defaults, as the form's skeleton while the settings load. */
const PLACEHOLDER: RecruitmentSettings = {
  privacyNoticeEn: SETTING_DEFAULTS['recruitment.privacyNotice.en'],
  privacyNoticeAr: SETTING_DEFAULTS['recruitment.privacyNotice.ar'],
  privacyNoticeVersion: SETTING_DEFAULTS['recruitment.privacyNotice.version'],
  careersIntroEn: SETTING_DEFAULTS['recruitment.careersIntro.en'],
  careersIntroAr: SETTING_DEFAULTS['recruitment.careersIntro.ar'],
  retentionMonths: SETTING_DEFAULTS['recruitment.retention.months'],
  captchaEnabled: SETTING_DEFAULTS['recruitment.captcha.enabled'],
  perIpPerHour: SETTING_DEFAULTS['recruitment.limits.perIpPerHour'],
  perIpEmailPerHour: SETTING_DEFAULTS['recruitment.limits.perIpEmailPerHour'],
};

const TEXT_FIELDS = ['privacyNoticeEn', 'privacyNoticeAr', 'careersIntroEn', 'careersIntroAr'] as const;
const OTHER_FIELDS = ['retentionMonths', 'captchaEnabled', 'perIpPerHour', 'perIpEmailPerHour'] as const;
/** What the notice's text is made of: a change to any of them makes a new version (G-13). */
const NOTICE_FIELDS = ['privacyNoticeEn', 'privacyNoticeAr', 'retentionMonths'] as const;

function toForm(s: RecruitmentSettings): RecruitmentSettingsFormValues {
  return {
    privacyNoticeEn: s.privacyNoticeEn,
    privacyNoticeAr: s.privacyNoticeAr,
    careersIntroEn: s.careersIntroEn,
    careersIntroAr: s.careersIntroAr,
    retentionMonths: s.retentionMonths,
    captchaEnabled: s.captchaEnabled,
    perIpPerHour: s.perIpPerHour,
    perIpEmailPerHour: s.perIpEmailPerHour,
  };
}

/**
 * The fields that differ from what is saved, as the API compares them (texts trimmed): only these
 * are sent, so each is one line of the audit entry, and a save that changes nothing sends nothing.
 */
export function recruitmentChanges(
  values: Partial<RecruitmentSettingsFormValues>,
  saved: RecruitmentSettings,
): RecruitmentSettingsInput {
  const out: RecruitmentSettingsInput = {};
  for (const key of TEXT_FIELDS) {
    const value = (values[key] ?? '').trim();
    // The stored text may end in a newline the API kept: compared trimmed, it is no change.
    if (value !== saved[key].trim()) out[key] = value;
  }
  for (const key of OTHER_FIELDS) {
    const value = values[key];
    if (value !== undefined && value !== null && value !== saved[key]) (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

/**
 * Settings → Recruitment (§12, plan T13): the careers website's privacy notice and intro (English and
 * Arabic), how long rejected and withdrawn applications are kept, and the spam limits. Every
 * recruitment role reads it; `recruitment.settings.edit` changes it.
 */
export function RecruitmentSection() {
  const { t } = useTranslation();
  const settings = useResource('recruitment-settings', () => GET_RECRUITMENT_SETTINGS());

  if (settings.error) {
    return (
      <SectionPanel title={t('settings.sections.recruitment.title')}>
        <ErrorState onRetry={settings.retry} retrying={settings.retrying} />
      </SectionPanel>
    );
  }
  if (!settings.data) {
    // The form itself as its skeleton (the §7 defaults as placeholders): every field in place.
    return (
      <SkeletonMask>
        <RecruitmentForm initial={PLACEHOLDER} onSaved={() => undefined} />
      </SkeletonMask>
    );
  }
  return <RecruitmentForm initial={settings.data} onSaved={(next) => settings.setData(() => next)} />;
}

function RecruitmentForm({
  initial,
  onSaved,
}: {
  initial: RecruitmentSettings;
  onSaved: (next: RecruitmentSettings) => void;
}) {
  const { t } = useTranslation();
  // Without the edit permission the section is shown read-only: no typing, no Save bar.
  const canEdit = useCan()('recruitment.settings.edit');
  const [saved, setSaved] = useState(false);
  // The version the last save made, shown until the next edit.
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  // Values waiting on the "lower the retention months" confirm.
  const [lowering, setLowering] = useState<RecruitmentSettingsFormValues | null>(null);
  const busy = useRef(false);
  const schema = useMemo(() => recruitmentSettingsFormSchema(t), [t]);
  const form = useForm<RecruitmentSettingsFormValues>({
    resolver: zodResolver(schema),
    mode: 'onChange',
    defaultValues: toForm(initial),
  });
  const { isDirty, isValid, isSubmitting } = form.formState;
  useReportDirty('recruitment', isDirty);
  const values = useWatch({ control: form.control });
  const changes = recruitmentChanges(values, initial);
  const noticeChanging = NOTICE_FIELDS.some((key) => key in changes);
  const version = initial.privacyNoticeVersion;

  async function save(formValues: RecruitmentSettingsFormValues) {
    if (busy.current) return;
    busy.current = true;
    try {
      const body = recruitmentChanges(formValues, initial);
      // Only spaces were added or removed: nothing to save, so nothing is sent.
      if (Object.keys(body).length === 0) {
        form.reset(toForm(initial));
        setSaved(true);
        return;
      }
      const res = await callApi(UPDATE_RECRUITMENT_SETTINGS(body));
      if (res.success && res.data) {
        // The whole saved state, so a change someone else made meanwhile shows too.
        form.reset(toForm(res.data));
        setSaved(true);
        // "Saved as version N" only when this save sent a notice or retention change.
        const madeVersion = NOTICE_FIELDS.some((key) => key in body) && res.data.privacyNoticeVersion > version;
        setSavedVersion(madeVersion ? res.data.privacyNoticeVersion : null);
        onSaved(res.data);
      }
    } finally {
      busy.current = false;
    }
  }

  const versionLine = !canEdit
    ? t('settings.recruitment.notice.current', { version })
    : noticeChanging
      ? t('settings.recruitment.notice.nextVersion', { version: version + 1 })
      : savedVersion !== null && !isDirty
        ? t('settings.recruitment.notice.savedVersion', { version: savedVersion })
        : t('settings.recruitment.notice.version', { version });

  return (
    <Form
      onSubmit={(e) => {
        setSaved(false);
        setSavedVersion(null);
        void form.handleSubmit((formValues) => {
          // Fewer months deletes older applications tonight, for good: ask first. Raising it doesn't.
          if (formValues.retentionMonths < initial.retentionMonths) setLowering(formValues);
          else return save(formValues);
        })(e);
      }}
      className="gap-6"
    >
      <SectionPanel title={t('settings.recruitment.notice.title')} description={t('settings.recruitment.notice.description')}>
        <div className="flex items-start gap-2.5 rounded-2xl bg-muted p-3.5 text-sm">
          <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="flex min-w-0 flex-col gap-1">
            <p role="status" aria-live="polite" className="font-semibold" data-testid="notice-version">
              {versionLine}
            </p>
            {canEdit ? (
              <p className="text-muted-foreground">
                {t('settings.recruitment.notice.slotHint', { slot: RETENTION_MONTHS_SLOT })}
              </p>
            ) : null}
          </div>
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <TextareaField
            control={form.control}
            name="privacyNoticeEn"
            label={t('settings.recruitment.notice.en')}
            placeholder={t('settings.recruitment.notice.placeholderEn')}
            rows={12}
            fixedHeight
            maxLength={RECRUITMENT_LIMITS.privacyNoticeMax}
            required
            disabled={!canEdit}
          />
          <TextareaField
            control={form.control}
            name="privacyNoticeAr"
            label={t('settings.recruitment.notice.ar')}
            placeholder={t('settings.recruitment.notice.placeholderAr')}
            rows={12}
            fixedHeight
            maxLength={RECRUITMENT_LIMITS.privacyNoticeMax}
            required
            disabled={!canEdit}
          />
        </div>
      </SectionPanel>

      <SectionPanel title={t('settings.recruitment.intro.title')} description={t('settings.recruitment.intro.description')}>
        <div className="grid gap-5 lg:grid-cols-2">
          <TextareaField
            control={form.control}
            name="careersIntroEn"
            label={t('settings.recruitment.intro.en')}
            placeholder={t('settings.recruitment.intro.placeholderEn')}
            rows={4}
            fixedHeight
            maxLength={RECRUITMENT_LIMITS.careersIntroMax}
            disabled={!canEdit}
          />
          <TextareaField
            control={form.control}
            name="careersIntroAr"
            label={t('settings.recruitment.intro.ar')}
            placeholder={t('settings.recruitment.intro.placeholderAr')}
            rows={4}
            fixedHeight
            maxLength={RECRUITMENT_LIMITS.careersIntroMax}
            disabled={!canEdit}
          />
        </div>
      </SectionPanel>

      <SectionPanel title={t('settings.recruitment.retention.title')} description={t('settings.recruitment.retention.description')}>
        <NumberField
          control={form.control}
          name="retentionMonths"
          label={t('settings.recruitment.retention.months')}
          hint={t('settings.recruitment.retention.monthsHint')}
          placeholder={t('settings.recruitment.retention.placeholder')}
          suffix={t('settings.recruitment.retention.unit')}
          required
          disabled={!canEdit}
          className="max-w-md"
        />
      </SectionPanel>

      <SectionPanel title={t('settings.recruitment.spam.title')} description={t('settings.recruitment.spam.description')}>
        <div className="grid gap-5 md:grid-cols-2">
          <NumberField
            control={form.control}
            name="perIpPerHour"
            label={t('settings.recruitment.spam.perIp')}
            hint={t('settings.recruitment.spam.perIpHint')}
            placeholder={t('settings.recruitment.spam.placeholderPerIp')}
            suffix={t('settings.recruitment.spam.perHour')}
            required
            disabled={!canEdit}
          />
          <NumberField
            control={form.control}
            name="perIpEmailPerHour"
            label={t('settings.recruitment.spam.perIpEmail')}
            hint={t('settings.recruitment.spam.perIpEmailHint')}
            placeholder={t('settings.recruitment.spam.placeholderPerIpEmail')}
            suffix={t('settings.recruitment.spam.perHour')}
            required
            disabled={!canEdit}
          />
        </div>
        <SwitchField
          control={form.control}
          name="captchaEnabled"
          label={t('settings.recruitment.spam.captcha')}
          hint={t('settings.recruitment.spam.captchaHint')}
          disabled={!canEdit}
        />
      </SectionPanel>

      {/* A child of the form, not of a card, so it can stay in view over the whole form. */}
      <Can permission="recruitment.settings.edit">
        <SaveBar
          dirty={isDirty}
          valid={isValid}
          saving={isSubmitting}
          saved={saved && !isDirty}
          onDiscard={() => {
            form.reset();
            setSaved(false);
          }}
        />
      </Can>
      <ConfirmDialog
        open={lowering !== null}
        onOpenChange={(open) => !open && setLowering(null)}
        title={t('settings.recruitment.retention.lowerTitle')}
        description={t('settings.recruitment.retention.lowerBody', { n: lowering?.retentionMonths ?? 0 })}
        confirmLabel={t('settings.recruitment.retention.lowerConfirm')}
        tone="destructive"
        onConfirm={async () => {
          // The dialog stays open (busy) until the save answers.
          if (lowering) await save(lowering);
          setLowering(null);
        }}
      />
    </Form>
  );
}
