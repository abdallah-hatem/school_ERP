import { Module } from '@nestjs/common';

/**
 * Recruitment (§12, spec docs/specs/2026-12-03-recruitment.md, plan
 * docs/plans/2026-12-03-recruitment-plan.md) — job posts and their applications, and the careers
 * website's internal API. Above `hr` in the module order: it reads HR through HR's front door and
 * calls `EmployeesService` to create a hired applicant's record; nothing below depends on it
 * (`.dependency-cruiser.cjs`). Accounting stays the top.
 *
 * T1 (foundation) is the data model, keys, settings and words; the services, endpoints and jobs
 * join this module task by task (T2 jobs, T3 the deadline close, T4 intake, T5 the pipeline, T6
 * hired → employee, T7 retention and settings, T9 the website's API).
 */
@Module({})
export class RecruitmentModule {}
