import { Injectable } from '@nestjs/common';
import type { RecruitmentSettings, RecruitmentSettingsParsed } from '@school-erp/shared';
import { SettingsService } from '../../../core/settings';
import { AfterCommit } from '../../../database/transactions';
import { RecruitmentSettingsRepository } from './recruitment-settings.repository';
import {
  RECRUITMENT_SETTING_KEYS,
  settingsChanges,
  toRecruitmentSettings,
  type RecruitmentValues,
} from './recruitment-settings.pure';

/**
 * Settings → Recruitment (§7, §12; spec → Settings, Privacy; plan T7): the privacy notice EN / AR
 * (plain text, `{retentionMonths}` filled in where it is shown), the careers intro EN / AR, the
 * retention months (1–36), the CAPTCHA switch and the two submission limits (G-22). Stored through
 * core's `SettingsService.setValues` (owner `recruitment`): one `recruitment.settings.update` entry
 * listing the changed keys, in the same transaction, and `settings.changed` after the commit.
 *
 * Saving the notice — or the retention months, which are in its text (G-13) — makes a new notice
 * version: an application records the version its applicant agreed to, and a form open with the old
 * one gets 400 `PRIVACY_NOTICE_CHANGED`. Two saves at once take turns (a transaction lock), so each
 * gets its own version.
 */
@Injectable()
export class RecruitmentSettingsService {
  constructor(
    private readonly settings: SettingsService,
    private readonly repository: RecruitmentSettingsRepository,
    private readonly afterCommit: AfterCommit,
  ) {}

  async get(): Promise<RecruitmentSettings> {
    return toRecruitmentSettings(await this.load());
  }

  async update(input: RecruitmentSettingsParsed, changedById: string | null): Promise<RecruitmentSettings> {
    return this.afterCommit.inTransaction(async () => {
      await this.repository.lockForSave();
      const current = await this.load();
      const changes = settingsChanges(current, input);
      // Always called: an unchanged save records nothing but still answers `@Audited`.
      await this.settings.setValues('recruitment', changes, changedById);
      return toRecruitmentSettings({ ...current, ...changes });
    });
  }

  private load(): Promise<RecruitmentValues> {
    return this.settings.getValues(RECRUITMENT_SETTING_KEYS);
  }
}
