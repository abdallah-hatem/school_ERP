import { Body, Controller, Get, Put } from '@nestjs/common';
import {
  recruitmentSettingsSchema,
  type AuthUser,
  type RecruitmentSettings,
  type RecruitmentSettingsParsed,
} from '@school-erp/shared';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { SchemaPipe } from '../../../common/pipes/schema.pipe';
import { Audited } from '../../../core/audit';
import { Permission } from '../../../core/permissions';
import { RecruitmentSettingsService } from './recruitment-settings.service';

/**
 * `/recruitment/settings` — Settings → Recruitment (§7, plan T7; the screen is T13). Read by every
 * recruitment role (`recruitment.jobs.view`: read-only on the screen); changed with
 * `recruitment.settings.edit` (HR manager), one `recruitment.settings.update` entry per save.
 */
@Controller('recruitment/settings')
export class RecruitmentSettingsController {
  constructor(private readonly settings: RecruitmentSettingsService) {}

  @Get()
  @Permission('recruitment.jobs.view')
  get(): Promise<RecruitmentSettings> {
    return this.settings.get();
  }

  /** Any of the fields; the notice or the retention months changed → a new notice version (G-13). */
  @Audited('recruitment.settings.update')
  @Put()
  @Permission('recruitment.settings.edit')
  update(
    @Body(new SchemaPipe(recruitmentSettingsSchema)) body: RecruitmentSettingsParsed,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<RecruitmentSettings> {
    return this.settings.update(body, user?.id ?? null);
  }
}
