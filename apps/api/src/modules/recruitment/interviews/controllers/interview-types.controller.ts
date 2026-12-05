import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { interviewTypeMoveSchema, type InterviewTypeMoveInput } from '@school-erp/shared';
import { SchemaPipe } from '../../../../common/pipes/schema.pipe';
import { ResponseUtil } from '../../../../common/utils/response.util';
import { Audited } from '../../../../core/audit';
import { Permission } from '../../../../core/permissions';
import { CreateListItemDto, ListItemsQueryDto, UpdateListItemDto } from '../../../../core/school-structure';
import { InterviewTypesService } from '../services/interview-types.service';

/** A page is asked for (Settings, a picker) rather than the whole list. */
const wantsPage = (q: ListItemsQueryDto) =>
  q.page !== undefined || q.limit !== undefined || Boolean(q.search) || q.ids !== undefined || q.excludeIds !== undefined;

/**
 * `/recruitment/interview-types` — the school's interview round types (Settings → Recruitment, owner
 * 2026-12-05): GET, POST, PATCH :id, POST :id/move. No DELETE: a type is hidden (`isActive: false`)
 * and stays on its rounds. Read by every recruitment role (`recruitment.jobs.view`, as Settings →
 * Recruitment and the round form's picker); changed with `recruitment.settings.edit`. The same body
 * as the other named lists (§3).
 */
@Controller('recruitment/interview-types')
export class InterviewTypesController {
  constructor(private readonly types: InterviewTypesService) {}

  @Get()
  @Permission('recruitment.jobs.view')
  async list(@Query() query: ListItemsQueryDto) {
    if (wantsPage(query)) return ResponseUtil.paginated(await this.types.page(query));
    return this.types.list(query.includeHidden);
  }

  @Audited('recruitment.interview_type.create')
  @Post()
  @Permission('recruitment.settings.edit')
  create(@Body() dto: CreateListItemDto) {
    return this.types.create(dto);
  }

  @Audited('recruitment.interview_type.update')
  @Patch(':id')
  @Permission('recruitment.settings.edit')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateListItemDto) {
    return this.types.update(id, dto);
  }

  /** One place up or down; already at that end → no change. */
  @Audited('recruitment.interview_type.update')
  @Post(':id/move')
  @Permission('recruitment.settings.edit')
  @HttpCode(HttpStatus.OK)
  move(@Param('id', ParseUUIDPipe) id: string, @Body(new SchemaPipe(interviewTypeMoveSchema)) body: InterviewTypeMoveInput) {
    return this.types.move(id, body.direction);
  }
}
