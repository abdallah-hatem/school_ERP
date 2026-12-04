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

/**
 * Recruitment demo data (§12, plan T22), idempotent: the demo job is matched by its English title and
 * each applicant by their email on it. A missing job is created and published; a missing applicant
 * applies as the website would (the intake service: their CV checked and stored, the reference, the
 * audit entry and HR's "new applications" notification) and is then walked to their stage one step at
 * a time through the pipeline, as the admin — so the stars, notes and History are the admin's. An
 * existing application is never touched again (HR may have moved it in a demo). A job HR closed or
 * archived is left as it is, and takes no new applications.
 */
export async function seedRecruitment(
  app: INestApplicationContext,
  ids: {
    departments: Map<string, string>;
    stages: Map<string, string>;
    jobTitles: Map<string, string>;
  },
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

  let job = await db.recruitmentJob.findFirst({
    where: { titleEn: DEMO_JOB.titleEn },
    orderBy: { createdAt: 'asc' },
    select: { id: true, status: true },
  });
  if (!job) {
    const input = jobInputSchema.parse({
      titleEn: DEMO_JOB.titleEn,
      titleAr: DEMO_JOB.titleAr,
      departmentId: ids.departments.get(DEMO_JOB.department)!,
      stageId: ids.stages.get(DEMO_JOB.stage)!,
      jobTitleId: ids.jobTitles.get(DEMO_JOB.jobTitle)!,
      employmentType: DEMO_JOB.employmentType,
      openings: DEMO_JOB.openings,
      descriptionEn: DEMO_JOB.descriptionEn,
      descriptionAr: DEMO_JOB.descriptionAr,
      requirementsEn: DEMO_JOB.requirementsEn,
      requirementsAr: DEMO_JOB.requirementsAr,
      questions: DEMO_JOB.questions,
    });
    const created = await asAdmin(() => jobs.create(input));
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
    const emailNorm = normalizeApplicantEmail(person.email);
    const exists = await db.recruitmentApplication.count({ where: { jobId: job.id, emailNorm } });
    if (exists) continue;
    const intake = get(ApplicationIntakeService);
    await asWebsite(() =>
      intake.submit({
        publicId: full.publicId,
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
    const { id } = await db.recruitmentApplication.findFirstOrThrow({
      where: { jobId: job.id, emailNorm },
      select: { id: true },
    });
    await asAdmin(() => walk(get(PipelineService), id, person));
    created += 1;
  }
  log(`recruitment ready (1 open job, ${DEMO_APPLICANTS.length} applications, ${created} new)`);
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
