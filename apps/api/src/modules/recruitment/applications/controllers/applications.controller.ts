import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  allApplicationsQuerySchema,
  applicationDeleteNowSchema,
  applicationEmployeeLinkSchema,
  applicationListQuerySchema,
  applicationMoveSchema,
  applicationNoteSchema,
  applicationRatingSchema,
  applicationRejectSchema,
  applicationReopenSchema,
  applicationWithdrawSchema,
  bulkRejectSchema,
  rejectRemainingSchema,
  selectableApplicationsQuerySchema,
  type AllApplicationsQueryParsed,
  type ApplicationDeleteNowParsed,
  type ApplicationListQueryParsed,
  type ApplicationMoveParsed,
  type ApplicationRejectParsed,
  type BulkRejectParsed,
  type RejectRemainingParsed,
  type SelectableApplicationsQueryParsed,
} from '@school-erp/shared';
import { SchemaPipe } from '../../../../common/pipes/schema.pipe';
import { Audited } from '../../../../core/audit';
import { Permission } from '../../../../core/permissions';
import { CreateEmployeeDto } from '../../../hr';
import { ApplicationsService } from '../services/applications.service';
import { HireService } from '../services/hire.service';
import { PipelineService } from '../services/pipeline.service';

/**
 * Applications and their pipeline (§12, plan T5). Reads need `recruitment.applications.view`; notes
 * and ratings `…review`; stage actions `…manage`; Delete now `recruitment.settings.edit` and
 * `…manage`. Each key must also cover the application's job's stage: outside, and for one's own
 * application when reading, 404 (never 403). Without the key at all the guard answers 403 (G-19).
 * Every write is one audit entry per application, labelled with its reference (§9).
 */
@Controller('recruitment')
export class ApplicationsController {
  constructor(
    private readonly applications: ApplicationsService,
    private readonly pipeline: PipelineService,
    private readonly hire: HireService,
  ) {}

  /** `?stage&search&page&limit` — one job's applications, with the count per stage. */
  @Get('jobs/:id/applications')
  @Permission('recruitment.applications.view')
  listForJob(
    @Param('id', ParseUUIDPipe) jobId: string,
    @Query(new SchemaPipe(applicationListQuerySchema)) query: ApplicationListQueryParsed,
  ) {
    return this.applications.listForJob(jobId, query);
  }

  /** Bulk reject (G-5): at most 200, all or nothing; already Rejected rows are skipped. */
  @Audited('recruitment.application.reject')
  @Post('jobs/:id/applications/reject')
  @Permission('recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  bulkReject(
    @Param('id', ParseUUIDPipe) jobId: string,
    @Body(new SchemaPipe(bulkRejectSchema)) body: BulkRejectParsed,
  ) {
    return this.pipeline.bulkReject(jobId, body);
  }

  /**
   * `?stage&search` — "Select all N matching" (G-5): the in-progress applications the list matches,
   * at most 201 (one more than a bulk reject takes), and how many in all.
   */
  @Get('jobs/:id/applications/selectable')
  @Permission('recruitment.applications.view', 'recruitment.applications.manage')
  selectable(
    @Param('id', ParseUUIDPipe) jobId: string,
    @Query(new SchemaPipe(selectableApplicationsQuerySchema)) query: SelectableApplicationsQueryParsed,
  ) {
    return this.applications.selectableForJob(jobId, query);
  }

  /** Reject the remaining: every application still in progress, if there are still `expectedCount`. */
  @Audited('recruitment.application.reject')
  @Post('jobs/:id/applications/reject-remaining')
  @Permission('recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  rejectRemaining(
    @Param('id', ParseUUIDPipe) jobId: string,
    @Body(new SchemaPipe(rejectRemainingSchema)) body: RejectRemainingParsed,
  ) {
    return this.pipeline.rejectRemaining(jobId, body);
  }

  /** `?jobId&stage&search&page&limit` — every job the reader may see, or one. */
  @Get('applications')
  @Permission('recruitment.applications.view')
  list(@Query(new SchemaPipe(allApplicationsQuerySchema)) query: AllApplicationsQueryParsed) {
    return this.applications.list(query);
  }

  @Get('applications/:id')
  @Permission('recruitment.applications.view')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.applications.get(id);
  }

  /**
   * The Add employee form's pre-fill for a Hired application with no employee record yet (plan T6):
   * name (in the field of its script), phone, email, national ID; the job's stage, department and job
   * title while visible; the work system. Needs what creating it needs.
   */
  @Get('applications/:id/employee-draft')
  @Permission('recruitment.applications.manage', 'hr.employees.create')
  employeeDraft(@Param('id', ParseUUIDPipe) id: string) {
    return this.hire.draft(id);
  }

  /**
   * Create employee record (plan T6): HR's Add employee body and rules; the employee is created
   * through HR's `EmployeesService` and linked, in one transaction. A second save → 409
   * `APPLICATION_ALREADY_LINKED`.
   */
  @Audited('recruitment.application.employee_link')
  @Post('applications/:id/employee')
  @Permission('recruitment.applications.manage', 'hr.employees.create')
  createEmployee(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateEmployeeDto) {
    return this.hire.createEmployee(id, dto);
  }

  /**
   * Link an employee already in HR (G-24: a former employee, or one HR added by hand — creating
   * would be refused for the national ID). The employee is read through HR's service (404 outside
   * the caller's `hr.employees.view` scope); one application per employee (409
   * `EMPLOYEE_LINKED_TO_APPLICATION`).
   */
  @Audited('recruitment.application.employee_link')
  @Post('applications/:id/employee-link')
  @Permission('recruitment.applications.manage', 'hr.employees.view')
  @HttpCode(HttpStatus.OK)
  linkEmployee(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(applicationEmployeeLinkSchema)) body: { employeeId: string },
  ) {
    return this.hire.linkExisting(id, body.employeeId);
  }

  /** A pipeline move with the stage the screen showed; the interview's date and place only to Interview. */
  @Audited('recruitment.application.move')
  @Post('applications/:id/move')
  @Permission('recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  move(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(applicationMoveSchema)) body: ApplicationMoveParsed,
  ) {
    return this.pipeline.move(id, body);
  }

  @Audited('recruitment.application.reject')
  @Post('applications/:id/reject')
  @Permission('recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(applicationRejectSchema)) body: ApplicationRejectParsed,
  ) {
    return this.pipeline.reject(id, body);
  }

  @Audited('recruitment.application.withdraw')
  @Post('applications/:id/withdraw')
  @Permission('recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  withdraw(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(applicationWithdrawSchema)) body: { fromStage: ApplicationMoveParsed['fromStage'] },
  ) {
    return this.pipeline.withdraw(id, body.fromStage);
  }

  /** Back to the stage it left (G-8). */
  @Audited('recruitment.application.reopen')
  @Post('applications/:id/reopen')
  @Permission('recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  reopen(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(applicationReopenSchema)) body: { fromStage: ApplicationMoveParsed['fromStage'] },
  ) {
    return this.pipeline.reopen(id, body.fromStage);
  }

  /** Append-only: there is no edit or delete of a note. */
  @Audited('recruitment.application.note_add')
  @Post('applications/:id/notes')
  @Permission('recruitment.applications.review')
  addNote(@Param('id', ParseUUIDPipe) id: string, @Body(new SchemaPipe(applicationNoteSchema)) body: { text: string }) {
    return this.pipeline.addNote(id, body.text);
  }

  /** One's own 1–5 stars, or null to clear them. */
  @Audited('recruitment.application.rate')
  @Put('applications/:id/rating')
  @Permission('recruitment.applications.review')
  rate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(applicationRatingSchema)) body: { stars: number | null },
  ) {
    return this.pipeline.rate(id, body.stars);
  }

  /** Delete a Rejected or Withdrawn application now, with the reason (G-23). */
  @Audited('recruitment.application.purge')
  @Post('applications/:id/delete-now')
  @Permission('recruitment.settings.edit', 'recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  deleteNow(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new SchemaPipe(applicationDeleteNowSchema)) body: ApplicationDeleteNowParsed,
  ) {
    return this.pipeline.deleteNow(id, body);
  }
}
