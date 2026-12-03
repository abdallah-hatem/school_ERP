import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  jobEditSchema,
  jobInputSchema,
  jobListQuerySchema,
  jobReopenSchema,
  type JobEditParsed,
  type JobInputParsed,
  type JobListQueryParsed,
  type JobReopenParsed,
} from '@school-erp/shared';
import { SchemaPipe } from '../../../../common/pipes/schema.pipe';
import { Audited } from '../../../../core/audit';
import { Permission } from '../../../../core/permissions';
import { JobsService } from '../services/jobs.service';

/**
 * Job posts (§12, plan T2). Reads need `recruitment.jobs.view`; writes `recruitment.jobs.manage`,
 * and both keys must cover the job's stage (outside: 404 `JOB_NOT_FOUND`, never 403). Without the key
 * at all the guard answers 403 (G-19). Every write is one audit entry on the job (§9).
 */
@Controller('recruitment/jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  /** `?status&stageId&departmentId&search&sort&page&limit` — paged, searched, filtered and ordered by the API. */
  @Get()
  @Permission('recruitment.jobs.view')
  list(@Query(new SchemaPipe(jobListQuerySchema)) query: JobListQueryParsed) {
    return this.jobs.list(query);
  }

  @Get(':id')
  @Permission('recruitment.jobs.view')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.get(id);
  }

  @Audited('recruitment.job.create')
  @Post()
  @Permission('recruitment.jobs.manage')
  create(@Body(new SchemaPipe(jobInputSchema)) body: JobInputParsed) {
    return this.jobs.create(body);
  }

  @Audited('recruitment.job.update')
  @Patch(':id')
  @Permission('recruitment.jobs.manage')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(jobEditSchema)) body: JobEditParsed,
  ) {
    return this.jobs.update(id, body);
  }

  /** Only a draft (E8). */
  @Audited('recruitment.job.delete')
  @Delete(':id')
  @Permission('recruitment.jobs.manage')
  @HttpCode(HttpStatus.OK)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.jobs.remove(id);
    return { deleted: true };
  }

  /** Copy as new draft, from any status (G-17). */
  @Audited('recruitment.job.copy')
  @Post(':id/copy')
  @Permission('recruitment.jobs.manage')
  copy(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.copy(id);
  }

  @Audited('recruitment.job.publish')
  @Post(':id/publish')
  @Permission('recruitment.jobs.manage')
  @HttpCode(HttpStatus.OK)
  publish(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.publish(id);
  }

  @Audited('recruitment.job.close')
  @Post(':id/close')
  @Permission('recruitment.jobs.manage')
  @HttpCode(HttpStatus.OK)
  close(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.close(id);
  }

  /** With the deadline it reopens with: empty, or today or later (E4). */
  @Audited('recruitment.job.reopen')
  @Post(':id/reopen')
  @Permission('recruitment.jobs.manage')
  @HttpCode(HttpStatus.OK)
  reopen(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(jobReopenSchema)) body: JobReopenParsed,
  ) {
    return this.jobs.reopen(id, body);
  }

  @Audited('recruitment.job.archive')
  @Post(':id/archive')
  @Permission('recruitment.jobs.manage')
  @HttpCode(HttpStatus.OK)
  archive(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.archive(id);
  }
}
