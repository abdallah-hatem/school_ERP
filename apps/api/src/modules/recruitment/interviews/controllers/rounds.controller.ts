import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import {
  interviewRoundCancelSchema,
  interviewRoundCreateSchema,
  interviewRoundResultSchema,
  interviewRoundUpdateSchema,
  type InterviewRoundCancelInput,
  type InterviewRoundCreateParsed,
  type InterviewRoundResultParsed,
  type InterviewRoundUpdateParsed,
} from '@school-erp/shared';
import { SchemaPipe } from '../../../../common/pipes/schema.pipe';
import { Audited } from '../../../../core/audit';
import { Permission } from '../../../../core/permissions';
import { RoundsService } from '../services/rounds.service';

/**
 * An application's interview rounds (owner, 2026-12-05): add, edit, result, cancel — each with
 * `recruitment.applications.manage` covering the job (outside: 404), only while the application is
 * at Interview, and one entry on the application. Each answers the application as its page shows it.
 * Rounds are read with the application (`GET /recruitment/applications/:id`).
 */
@Controller('recruitment/applications/:id/rounds')
export class RoundsController {
  constructor(private readonly rounds: RoundsService) {}

  @Audited('recruitment.application.round_add')
  @Post()
  @Permission('recruitment.applications.manage')
  add(@Param('id', ParseUUIDPipe) id: string, @Body(new SchemaPipe(interviewRoundCreateSchema)) body: InterviewRoundCreateParsed) {
    return this.rounds.add(id, body);
  }

  /** The whole round with the version the screen showed (a colleague's change since: 409). */
  @Audited('recruitment.application.round_update')
  @Patch(':roundId')
  @Permission('recruitment.applications.manage')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roundId', ParseUUIDPipe) roundId: string,
    @Body(new SchemaPipe(interviewRoundUpdateSchema)) body: InterviewRoundUpdateParsed,
  ) {
    return this.rounds.update(id, roundId, body);
  }

  @Audited('recruitment.application.round_result')
  @Put(':roundId/result')
  @Permission('recruitment.applications.manage')
  setResult(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roundId', ParseUUIDPipe) roundId: string,
    @Body(new SchemaPipe(interviewRoundResultSchema)) body: InterviewRoundResultParsed,
  ) {
    return this.rounds.setResult(id, roundId, body.result, body.version);
  }

  /** Kept, marked cancelled; there is no delete. */
  @Audited('recruitment.application.round_cancel')
  @Post(':roundId/cancel')
  @Permission('recruitment.applications.manage')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roundId', ParseUUIDPipe) roundId: string,
    @Body(new SchemaPipe(interviewRoundCancelSchema)) body: InterviewRoundCancelInput,
  ) {
    return this.rounds.cancel(id, roundId, body.version);
  }
}
