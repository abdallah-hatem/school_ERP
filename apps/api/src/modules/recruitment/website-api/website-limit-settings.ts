import { Injectable } from '@nestjs/common';
import type { WebsiteLimitSettings, WebsiteSubmissionSettings } from '../../../common/rate-limit';
import { SettingsService } from '../../../core/settings';

/**
 * Settings → Recruitment's submission limits (G-22), read by the `website` rate-limit bucket
 * (`common/rate-limit`, which knows no module) through `WEBSITE_LIMIT_SETTINGS`. Read per
 * submission, so a change applies to the next one.
 */
@Injectable()
export class WebsiteLimitSettingsSource implements WebsiteLimitSettings {
  constructor(private readonly settings: SettingsService) {}

  async submissionSettings(): Promise<WebsiteSubmissionSettings> {
    const v = await this.settings.getValues([
      'recruitment.limits.perIpPerHour',
      'recruitment.limits.perIpEmailPerHour',
    ]);
    return {
      perIpPerHour: v['recruitment.limits.perIpPerHour'],
      perIpEmailPerHour: v['recruitment.limits.perIpEmailPerHour'],
    };
  }
}
