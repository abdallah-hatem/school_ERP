import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TransactionHost } from '@nestjs-cls/transactional';
import { APPLICATION_REFERENCE_COUNTER, applicationReference } from '@school-erp/shared';
import type { DbAdapter, DbClient } from '../../../../database/transactions';
import type { AnswerValue } from '../intake.pure';

/** An application as intake writes it (never the search columns, never a stage but New). */
export interface NewApplicationData {
  jobId: string;
  fullName: string;
  phone: string;
  phoneNorm: string;
  email: string;
  emailNorm: string;
  nationalId: string | null;
  note: string | null;
  cvUrl: string;
  cvMimeType: string;
  cvSizeBytes: number;
  language: string;
  consentAt: Date;
  privacyNoticeVersion: number;
  appliedAt: Date;
}

/** A live application the new submission repeats: the one that gets "applied again". */
export interface DuplicateRow {
  id: string;
  reference: string;
  appliedAgainCount: number;
}

/**
 * Intake's reads and writes (plan T4): the job by its public id, the duplicate check, the reference
 * counter, the new application with its answers, "applied again", and the users whose linked
 * employee may be the applicant (G-6). All through the request's
 * transaction (`txHost.tx`), so the application, its entry and its notifications commit together.
 */
@Injectable()
export class ApplicationIntakeRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  /** The job's id from the website's address. */
  async jobIdByPublicId(publicId: string): Promise<string | null> {
    const row = await this.db.recruitmentJob.findUnique({ where: { publicId }, select: { id: true } });
    return row?.id ?? null;
  }

  /**
   * The live (not deleted) application to the same job with the same email **or** phone (spec →
   * Duplicates, G-10), the oldest first, its row locked: two repeats at once count one after the other.
   */
  async findDuplicate(jobId: string, emailNorm: string, phoneNorm: string): Promise<DuplicateRow | null> {
    const [row] = await this.db.$queryRaw<{ id: string; reference: string; applied_again_count: number }[]>`
      SELECT "id", "reference", "applied_again_count"
      FROM "recruitment_applications"
      WHERE "job_id" = ${jobId}::uuid AND "deleted_at" IS NULL
        AND ("email_norm" = ${emailNorm} OR "phone_norm" = ${phoneNorm})
      ORDER BY "applied_at", "id"
      LIMIT 1
      FOR UPDATE`;
    return row ? { id: row.id, reference: row.reference, appliedAgainCount: row.applied_again_count } : null;
  }

  /** The application a submission id already reached (G-26) — stored or counted "applied again" — or null. */
  async findBySubmissionId(submissionId: string): Promise<{ id: string; reference: string } | null> {
    const seen = await this.db.recruitmentSubmission.findUnique({
      where: { id: submissionId },
      select: { application: { select: { id: true, reference: true } } },
    });
    return seen?.application ?? null;
  }

  /** Remembers that `submissionId` reached `applicationId` (G-26), in the submission's transaction. */
  async rememberSubmission(submissionId: string, applicationId: string): Promise<void> {
    await this.db.recruitmentSubmission.create({ data: { id: submissionId, applicationId } });
  }

  /** "Applied again": the count and its date, nothing else (its CV, answers, stage and decided at stay, G-8). */
  async markAppliedAgain(id: string, at: Date): Promise<number> {
    const row = await this.db.recruitmentApplication.update({
      where: { id },
      data: { appliedAgainCount: { increment: 1 }, appliedAgainAt: at },
      select: { appliedAgainCount: true },
    });
    return row.appliedAgainCount;
  }

  /**
   * The next `APP-nnnn`: the counter bumped with one atomic upsert in this transaction (like employee
   * codes), so two submissions never share one and a rolled-back one hands its number to nobody.
   */
  async nextReference(): Promise<string> {
    const [counter] = await this.db.$queryRaw<{ value: number }[]>(Prisma.sql`
      INSERT INTO counters (name, value, updated_at)
      VALUES (${APPLICATION_REFERENCE_COUNTER}, 1, now())
      ON CONFLICT (name) DO UPDATE SET value = counters.value + 1, updated_at = now()
      RETURNING value`);
    if (!counter) throw new Error('application reference counter returned no row');
    return applicationReference(Number(counter.value));
  }

  /** The new application (stage New) and its answers. */
  async create(reference: string, data: NewApplicationData, answers: readonly AnswerValue[]): Promise<{ id: string }> {
    return this.db.recruitmentApplication.create({
      data: {
        ...data,
        reference,
        answers: { create: answers.map((a) => ({ questionId: a.questionId, valueText: a.valueText, valueBool: a.valueBool })) },
      },
      select: { id: true },
    });
  }

  /** Every user linked to an employee, with that employee's email and phone as typed (G-3, G-6). */
  linkedUserContacts(): Promise<{ userId: string; email: string | null; phone: string }[]> {
    return this.db.user
      .findMany({
        where: { employeeId: { not: null } },
        select: { id: true, linkedEmployee: { select: { email: true, phone: true } } },
      })
      .then((rows) =>
        rows.flatMap((r) => (r.linkedEmployee ? [{ userId: r.id, email: r.linkedEmployee.email, phone: r.linkedEmployee.phone }] : [])),
      );
  }
}
