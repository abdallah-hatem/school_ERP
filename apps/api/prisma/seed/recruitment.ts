import type { INestApplicationContext } from '@nestjs/common';
import {
  applicationMoveSchema,
  applicationRejectSchema,
  ApplicationStage,
  jobInputSchema,
  JobStatus,
  normalizeApplicantEmail,
  type AuthUser,
} from '@school-erp/shared';
import { CLS_REQ, ClsService } from 'nestjs-cls';
import type { ServiceCaller } from '../../src/common/decorators/service-key.decorator';
import { SettingsService } from '../../src/core/settings';
import { DatabaseService } from '../../src/database/database.service';
import { ApplicationIntakeService } from '../../src/modules/recruitment/applications/services/application-intake.service';
import { PipelineService } from '../../src/modules/recruitment/applications/services/pipeline.service';
import { JobsService } from '../../src/modules/recruitment/jobs/services/jobs.service';
import {
  DEMO_APPLICANTS,
  DEMO_JOB,
  demoCvPdf,
  FORWARD,
  type SeedApplicant,
} from './data/recruitment';

const log = (msg: string) => console.log(`seed: ${msg}`);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface ListIds {
  departments: Map<string, string>;
  stages: Map<string, string>;
  jobTitles: Map<string, string>;
}

type ListKind = 'department' | 'stage' | 'job title';
type ListRow = { id: string; nameEn: string; nameAr: string; isActive: boolean };

/**
 * Recruitment demo data (§12, plan T22), idempotent. The demo job is found by its seed key (a fixed
 * public id), so a job HR renamed is still found; each applicant by their seed key (the website's
 * submission id, kept with the application even once it is deleted or anonymised), so an applicant
 * HR deleted never comes back. A missing job is created and published; a missing applicant applies as
 * the website would (the intake service: their CV checked and stored, the reference, the audit entry
 * and HR's "new applications" notification) and is then walked to their stage one step at a time
 * through the pipeline, as the admin — so the stars, notes and History are the admin's. An existing
 * application is never touched again (HR may have moved it in a demo). A job HR closed or archived is
 * left as it is.
 *
 * Tolerant of an older demo database: a list item the job expects that is missing or hidden is looked
 * up by its names among the visible ones, else left out (stage, job title) or the job skipped
 * (department: needed to publish), with a line in the log. A step that still fails is logged and
 * skipped: recruitment never stops the rest of the seed half-way.
 */
export async function seedRecruitment(
  app: INestApplicationContext,
  ids: ListIds,
  adminId: string,
): Promise<void> {
  try {
    await seedJobAndApplicants(app, ids, adminId);
  } catch (error) {
    log(`recruitment skipped: ${message(error)}`);
  }
}

async function seedJobAndApplicants(
  app: INestApplicationContext,
  ids: ListIds,
  adminId: string,
): Promise<void> {
  const get = <T>(token: new (...args: never[]) => T): T => app.get(token, { strict: false });
  const db = get(DatabaseService);
  const jobs = get(JobsService);
  const admin = await db.user.findUniqueOrThrow({
    where: { id: adminId },
    select: { id: true, email: true, name: true },
  });
  const cls = get(ClsService);
  // HR's steps as the admin (the job's and applications' History name them); the applications come
  // in as the careers website sends them (their entries read "the careers website").
  const asAdmin = within(cls, { user: { ...admin, mustChangePassword: false } satisfies AuthUser });
  const asWebsite = within(cls, { serviceCaller: 'website' });

  let job = await db.recruitmentJob.findUnique({
    where: { publicId: DEMO_JOB.publicId },
    select: { id: true, status: true },
  });
  if (!job) {
    const departmentId = await usable(db, 'department', ids.departments.get(DEMO_JOB.department));
    if (!departmentId) {
      log('recruitment skipped: the demo job needs a visible department to publish');
      return;
    }
    const input = jobInputSchema.parse({
      titleEn: DEMO_JOB.titleEn,
      titleAr: DEMO_JOB.titleAr,
      departmentId,
      stageId: await usable(db, 'stage', ids.stages.get(DEMO_JOB.stage)),
      jobTitleId: await usable(db, 'job title', ids.jobTitles.get(DEMO_JOB.jobTitle)),
      employmentType: DEMO_JOB.employmentType,
      openings: DEMO_JOB.openings,
      descriptionEn: DEMO_JOB.descriptionEn,
      descriptionAr: DEMO_JOB.descriptionAr,
      requirementsEn: DEMO_JOB.requirementsEn,
      requirementsAr: DEMO_JOB.requirementsAr,
      questions: DEMO_JOB.questions,
    });
    const created = await asAdmin(() => jobs.create(input));
    // The seed key: the fixed public id in place of the random one, while the job is still a draft
    // (its address hasn't been shown anywhere yet).
    await db.recruitmentJob.update({ where: { id: created.id }, data: { publicId: DEMO_JOB.publicId } });
    job = { id: created.id, status: JobStatus.DRAFT };
  }
  if (job.status === JobStatus.DRAFT) {
    const id = job.id;
    await asAdmin(() => jobs.publish(id));
    job.status = JobStatus.OPEN;
  }
  if (job.status !== JobStatus.OPEN) {
    log(`recruitment: the demo job is ${job.status.toLowerCase()} — left as it is`);
    return;
  }

  const full = await jobs.get(job.id);
  const version = Number(
    (await get(SettingsService).getValues(['recruitment.privacyNotice.version']))[
      'recruitment.privacyNotice.version'
    ],
  );

  let created = 0;
  for (const person of DEMO_APPLICANTS) {
    // Seeded before (deleted or anonymised since included), or the same person applied for real.
    const seeded = await db.recruitmentSubmission.count({ where: { id: person.submissionId } });
    const live = await db.recruitmentApplication.count({
      where: { jobId: job.id, emailNorm: normalizeApplicantEmail(person.email), deletedAt: null },
    });
    if (seeded || live) continue;
    try {
      await asWebsite(() =>
        get(ApplicationIntakeService).submit({
          publicId: full.publicId,
          submissionId: person.submissionId,
          application: {
            fullName: person.fullName,
            phone: person.phone,
            email: person.email,
            answers: full.questions
              .map((q, i) => ({ questionId: q.id, value: person.answers[i] }))
              .filter(
                (a): a is { questionId: string; value: string | boolean } =>
                  a.value !== null && a.value !== undefined,
              ),
            consent: true,
            privacyNoticeVersion: version,
            language: person.language,
          },
          cv: demoCvPdf(person.cvName, cvLines(person)),
        }),
      );
      const { applicationId } = await db.recruitmentSubmission.findUniqueOrThrow({
        where: { id: person.submissionId },
        select: { applicationId: true },
      });
      await asAdmin(() => walk(get(PipelineService), applicationId, person));
      created += 1;
    } catch (error) {
      log(`recruitment: demo applicant ${person.cvName} skipped — ${message(error)}`);
    }
  }
  log(`recruitment ready (1 open job, ${DEMO_APPLICANTS.length} applications, ${created} new)`);
}

/**
 * The list item's id when it can go on a new job: there and visible. Else a visible item with one of
 * its names (a school that hid the seed's copy and made its own); else null. Logged either way.
 */
async function usable(db: DatabaseService, kind: ListKind, id: string | undefined): Promise<string | null> {
  const select = { id: true, nameEn: true, nameAr: true, isActive: true } as const;
  const find = (where: object): Promise<ListRow | null> =>
    kind === 'department'
      ? db.department.findFirst({ where, select })
      : kind === 'stage'
        ? db.stage.findFirst({ where, select })
        : db.jobTitle.findFirst({ where, select });
  const row = id ? await find({ id }) : null;
  if (row?.isActive) return row.id;
  const other = row
    ? await find({ isActive: true, OR: [{ nameEn: row.nameEn }, { nameAr: row.nameAr }] })
    : null;
  log(
    `recruitment: the demo job's ${kind} is ${row ? 'hidden' : 'missing'} — ` +
      (other ? 'using the visible one of the same name' : 'left out'),
  );
  return other?.id ?? null;
}

/** Moves a new application to the applicant's seed stage, then adds the admin's stars and note. */
async function walk(pipeline: PipelineService, id: string, person: SeedApplicant): Promise<void> {
  if (person.stage === ApplicationStage.REJECTED) {
    await pipeline.reject(
      id,
      applicationRejectSchema.parse({ fromStage: ApplicationStage.NEW, reason: person.rejection }),
    );
  } else {
    const target = FORWARD.indexOf(person.stage);
    for (let i = 1; i <= target; i++) {
      const toStage = FORWARD[i];
      await pipeline.move(
        id,
        applicationMoveSchema.parse({
          fromStage: FORWARD[i - 1],
          toStage,
          ...(toStage === ApplicationStage.INTERVIEW && person.interviewPlace
            ? { interviewPlace: person.interviewPlace }
            : {}),
        }),
      );
    }
  }
  if (person.stars) await pipeline.rate(id, person.stars);
  if (person.note) await pipeline.addNote(id, person.note);
}

function cvLines(person: SeedApplicant): string[] {
  const years = person.answers[0];
  return [
    `Email: ${person.email}    Phone: ${person.phone}`,
    `Mathematics teacher - ${/^\d+$/.test(years) ? years : 'several'} years of teaching`,
    'B.Sc. Mathematics',
  ];
}

/**
 * Runs `fn` inside a request context holding `request` (a signed-in user, or the website's service
 * key), which the services read the actor from: ratings and notes are only taken from a person.
 */
function within(cls: ClsService, request: { user?: AuthUser; serviceCaller?: ServiceCaller }) {
  return <T>(fn: () => Promise<T>): Promise<T> =>
    cls.run(() => {
      cls.set(CLS_REQ, { ...request, headers: {}, ip: undefined });
      return fn();
    });
}
