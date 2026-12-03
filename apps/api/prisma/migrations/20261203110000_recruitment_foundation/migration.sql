-- Recruitment foundation (T1, plan docs/plans/2026-12-03-recruitment-plan.md; spec
-- docs/specs/2026-12-03-recruitment.md → Entities). New tables only; no existing table changes.
-- Department, stage and job title are Restrict on a job (G-20): one in use is never deleted, only
-- hidden. Applications are never hard-deleted: the retention job clears their personal fields and
-- sets `deleted_at`, so their answers, notes and ratings are deleted explicitly (Restrict).


-- CreateEnum
CREATE TYPE "RecruitmentJobStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "RecruitmentClosedHow" AS ENUM ('BY_HAND', 'DEADLINE');

-- CreateEnum
CREATE TYPE "RecruitmentQuestionType" AS ENUM ('SHORT_TEXT', 'LONG_TEXT', 'YES_NO');

-- CreateEnum
CREATE TYPE "RecruitmentApplicationStage" AS ENUM ('NEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "RecruitmentRejectionReason" AS ENUM ('NOT_A_FIT', 'POSITION_FILLED', 'NO_SHOW_INTERVIEW', 'DECLINED_AFTER_OFFER', 'OTHER');

-- CreateEnum
CREATE TYPE "RecruitmentDeletionReason" AS ENUM ('RETENTION_RULE', 'APPLICANT_REQUEST', 'ENTERED_BY_MISTAKE', 'OTHER');

-- CreateTable
CREATE TABLE "recruitment_jobs" (
    "id" UUID NOT NULL,
    "public_id" VARCHAR(8) NOT NULL,
    "title_en" VARCHAR(150) NOT NULL DEFAULT '',
    "title_ar" VARCHAR(150) NOT NULL DEFAULT '',
    "department_id" UUID,
    "stage_id" UUID,
    "job_title_id" UUID,
    "employment_type" "WorkSystem",
    "openings" INTEGER NOT NULL DEFAULT 1,
    "deadline" DATE,
    "description_en" TEXT,
    "description_ar" TEXT,
    "requirements_en" TEXT,
    "requirements_ar" TEXT,
    "status" "RecruitmentJobStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "closed_how" "RecruitmentClosedHow",
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "search_text" TEXT GENERATED ALWAYS AS (search_fold(coalesce("title_en", '') || ' ' || coalesce("title_ar", ''))) STORED,
    "search_compact" TEXT GENERATED ALWAYS AS (replace(search_fold(coalesce("title_en", '') || ' ' || coalesce("title_ar", '')), ' ', '')) STORED,

    CONSTRAINT "recruitment_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recruitment_jobs_openings_check" CHECK ("openings" BETWEEN 1 AND 50),
    -- Only a draft may lack a title, its department or its employment type (publish checks them).
    CONSTRAINT "recruitment_jobs_published_complete_check" CHECK (
        "status" = 'DRAFT'
        OR ("title_en" <> '' AND "title_ar" <> '' AND "department_id" IS NOT NULL AND "employment_type" IS NOT NULL)
    ),
    -- G-11: a closed job always says when and how (by hand: that moment; deadline: the day's end).
    CONSTRAINT "recruitment_jobs_closed_check" CHECK (
        "status" <> 'CLOSED' OR ("closed_at" IS NOT NULL AND "closed_how" IS NOT NULL)
    )
);

-- CreateTable
CREATE TABLE "recruitment_job_questions" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "label_en" VARCHAR(200) NOT NULL,
    "label_ar" VARCHAR(200) NOT NULL,
    "type" "RecruitmentQuestionType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_job_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_applications" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "job_id" UUID NOT NULL,
    "full_name" VARCHAR(200),
    "phone" VARCHAR(40),
    "phone_norm" VARCHAR(40),
    "email" VARCHAR(254),
    "email_norm" VARCHAR(254),
    "national_id" VARCHAR(14),
    "note" VARCHAR(1000),
    "cv_url" TEXT,
    "cv_mime_type" TEXT,
    "cv_size_bytes" INTEGER,
    "cv_pending_delete" BOOLEAN NOT NULL DEFAULT false,
    "language" VARCHAR(2) NOT NULL,
    "consent_at" TIMESTAMP(3) NOT NULL,
    "privacy_notice_version" INTEGER NOT NULL,
    "stage" "RecruitmentApplicationStage" NOT NULL DEFAULT 'NEW',
    "decided_from_stage" "RecruitmentApplicationStage",
    "stage_changed_by_id" UUID,
    "stage_changed_at" TIMESTAMP(3),
    "rejection_reason" "RecruitmentRejectionReason",
    "rejection_note" VARCHAR(500),
    "interview_at" TIMESTAMP(3),
    "interview_place" VARCHAR(200),
    "applied_again_count" INTEGER NOT NULL DEFAULT 0,
    "applied_again_at" TIMESTAMP(3),
    "employee_id" UUID,
    "decided_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "deletion_reason" "RecruitmentDeletionReason",
    "deletion_note" VARCHAR(500),
    "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "search_text" TEXT GENERATED ALWAYS AS (search_fold(coalesce("reference", '') || ' ' || coalesce("full_name", '') || ' ' || coalesce("email", '') || ' ' || coalesce("phone", '') || ' ' || coalesce("phone_norm", ''))) STORED,
    "search_compact" TEXT GENERATED ALWAYS AS (replace(search_fold(coalesce("reference", '') || ' ' || coalesce("full_name", '') || ' ' || coalesce("email", '') || ' ' || coalesce("phone", '') || ' ' || coalesce("phone_norm", '')), ' ', '')) STORED,

    CONSTRAINT "recruitment_applications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recruitment_applications_language_check" CHECK ("language" IN ('en', 'ar')),
    -- Only a hired application is linked to an employee record (hired → employee).
    CONSTRAINT "recruitment_applications_employee_hired_check" CHECK ("employee_id" IS NULL OR "stage" = 'HIRED'),
    -- A decision always has its date: the retention clock counts from it (G-8).
    CONSTRAINT "recruitment_applications_decided_at_check" CHECK (
        "stage" NOT IN ('HIRED', 'REJECTED', 'WITHDRAWN') OR "decided_at" IS NOT NULL
    ),
    -- A CV waiting to be deleted keeps its link until the file is really gone (spec → Retention).
    CONSTRAINT "recruitment_applications_cv_pending_check" CHECK (NOT "cv_pending_delete" OR "cv_url" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "recruitment_application_answers" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "value_text" VARCHAR(2000),
    "value_bool" BOOLEAN,

    CONSTRAINT "recruitment_application_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_application_notes" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "author_id" UUID,
    "author_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_application_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_application_ratings" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "stars" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_application_ratings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recruitment_application_ratings_stars_check" CHECK ("stars" BETWEEN 1 AND 5)
);

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_jobs_public_id_key" ON "recruitment_jobs"("public_id");

-- CreateIndex
CREATE INDEX "recruitment_jobs_status_idx" ON "recruitment_jobs"("status");

-- CreateIndex
CREATE INDEX "recruitment_jobs_department_id_idx" ON "recruitment_jobs"("department_id");

-- CreateIndex
CREATE INDEX "recruitment_jobs_stage_id_idx" ON "recruitment_jobs"("stage_id");

-- CreateIndex
CREATE INDEX "recruitment_jobs_job_title_id_idx" ON "recruitment_jobs"("job_title_id");

-- CreateIndex
CREATE INDEX "recruitment_jobs_status_deadline_idx" ON "recruitment_jobs"("status", "deadline");

-- CreateIndex
CREATE INDEX "recruitment_jobs_published_at_idx" ON "recruitment_jobs"("published_at");

-- CreateIndex
CREATE INDEX "recruitment_jobs_created_by_id_idx" ON "recruitment_jobs"("created_by_id");

-- CreateIndex
CREATE INDEX "recruitment_jobs_updated_by_id_idx" ON "recruitment_jobs"("updated_by_id");

-- CreateIndex
CREATE INDEX "recruitment_jobs_search_text_idx" ON "recruitment_jobs" USING GIN ("search_text" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "recruitment_jobs_search_compact_idx" ON "recruitment_jobs" USING GIN ("search_compact" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "recruitment_job_questions_job_id_sort_order_idx" ON "recruitment_job_questions"("job_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_applications_reference_key" ON "recruitment_applications"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_applications_cv_url_key" ON "recruitment_applications"("cv_url");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_applications_employee_id_key" ON "recruitment_applications"("employee_id");

-- CreateIndex
CREATE INDEX "recruitment_applications_job_id_stage_applied_at_idx" ON "recruitment_applications"("job_id", "stage", "applied_at");

-- CreateIndex
CREATE INDEX "recruitment_applications_stage_idx" ON "recruitment_applications"("stage");

-- CreateIndex
CREATE INDEX "recruitment_applications_deleted_at_idx" ON "recruitment_applications"("deleted_at");

-- CreateIndex
CREATE INDEX "recruitment_applications_email_norm_idx" ON "recruitment_applications"("email_norm");

-- CreateIndex
CREATE INDEX "recruitment_applications_phone_norm_idx" ON "recruitment_applications"("phone_norm");

-- CreateIndex
CREATE INDEX "recruitment_applications_stage_changed_by_id_idx" ON "recruitment_applications"("stage_changed_by_id");

-- CreateIndex
CREATE INDEX "recruitment_applications_search_text_idx" ON "recruitment_applications" USING GIN ("search_text" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "recruitment_applications_search_compact_idx" ON "recruitment_applications" USING GIN ("search_compact" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "recruitment_application_answers_question_id_idx" ON "recruitment_application_answers"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_application_answers_application_id_question_id_key" ON "recruitment_application_answers"("application_id", "question_id");

-- CreateIndex
CREATE INDEX "recruitment_application_notes_application_id_created_at_idx" ON "recruitment_application_notes"("application_id", "created_at");

-- CreateIndex
CREATE INDEX "recruitment_application_notes_author_id_idx" ON "recruitment_application_notes"("author_id");

-- CreateIndex
CREATE INDEX "recruitment_application_ratings_user_id_idx" ON "recruitment_application_ratings"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_application_ratings_application_id_user_id_key" ON "recruitment_application_ratings"("application_id", "user_id");

-- AddForeignKey
ALTER TABLE "recruitment_jobs" ADD CONSTRAINT "recruitment_jobs_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_jobs" ADD CONSTRAINT "recruitment_jobs_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_jobs" ADD CONSTRAINT "recruitment_jobs_job_title_id_fkey" FOREIGN KEY ("job_title_id") REFERENCES "job_titles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_jobs" ADD CONSTRAINT "recruitment_jobs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_jobs" ADD CONSTRAINT "recruitment_jobs_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_job_questions" ADD CONSTRAINT "recruitment_job_questions_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "recruitment_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_applications" ADD CONSTRAINT "recruitment_applications_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "recruitment_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_applications" ADD CONSTRAINT "recruitment_applications_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_applications" ADD CONSTRAINT "recruitment_applications_stage_changed_by_id_fkey" FOREIGN KEY ("stage_changed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_answers" ADD CONSTRAINT "recruitment_application_answers_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "recruitment_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_answers" ADD CONSTRAINT "recruitment_application_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "recruitment_job_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_notes" ADD CONSTRAINT "recruitment_application_notes_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "recruitment_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_notes" ADD CONSTRAINT "recruitment_application_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_ratings" ADD CONSTRAINT "recruitment_application_ratings_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "recruitment_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_ratings" ADD CONSTRAINT "recruitment_application_ratings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One application per job per email and per phone, among those not deleted (spec → Duplicates,
-- G-10): a second submission is "applied again" on the first. Partial unique indexes Prisma can't
-- declare (see the WARNING on the model); a deleted application is out of them, so applying again
-- after it is a new application (edge case 17).
CREATE UNIQUE INDEX "recruitment_applications_job_email_live_key"
    ON "recruitment_applications"("job_id", "email_norm") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "recruitment_applications_job_phone_live_key"
    ON "recruitment_applications"("job_id", "phone_norm") WHERE "deleted_at" IS NULL;

-- The retention job's due applications (rejected / withdrawn, not yet deleted) and the nightly CV
-- retry: partial indexes, also only in SQL.
CREATE INDEX "recruitment_applications_retention_idx"
    ON "recruitment_applications"("stage", "decided_at") WHERE "deleted_at" IS NULL;
CREATE INDEX "recruitment_applications_cv_pending_delete_idx"
    ON "recruitment_applications"("id") WHERE "cv_pending_delete";

-- APP-0001… come from the `counters` row 'recruitment_application_reference', bumped in the
-- submission's transaction like employee codes (gapless, never reused): no sequence.

-- The six recruitment keys for the starting roles (plan → Permissions and scope, GUESS): view and
-- review — HR manager, HR officer, principal (all), stage head (own stage); manage — HR manager and
-- HR officer (all); settings — HR manager. The System admin's stored list too (it holds every key).
-- Joined on the role's key, so a deleted starting role is skipped; idempotent.
INSERT INTO "role_permissions" ("role_id", "permission_key", "scope")
SELECT r."id", g.permission_key, g.scope::"PermissionScope"
FROM (VALUES
    ('system_admin', 'recruitment.jobs.view', 'all'),
    ('system_admin', 'recruitment.jobs.manage', 'all'),
    ('system_admin', 'recruitment.applications.view', 'all'),
    ('system_admin', 'recruitment.applications.review', 'all'),
    ('system_admin', 'recruitment.applications.manage', 'all'),
    ('system_admin', 'recruitment.settings.edit', 'all'),
    ('hr_manager', 'recruitment.jobs.view', 'all'),
    ('hr_manager', 'recruitment.jobs.manage', 'all'),
    ('hr_manager', 'recruitment.applications.view', 'all'),
    ('hr_manager', 'recruitment.applications.review', 'all'),
    ('hr_manager', 'recruitment.applications.manage', 'all'),
    ('hr_manager', 'recruitment.settings.edit', 'all'),
    ('hr_officer', 'recruitment.jobs.view', 'all'),
    ('hr_officer', 'recruitment.jobs.manage', 'all'),
    ('hr_officer', 'recruitment.applications.view', 'all'),
    ('hr_officer', 'recruitment.applications.review', 'all'),
    ('hr_officer', 'recruitment.applications.manage', 'all'),
    ('principal', 'recruitment.jobs.view', 'all'),
    ('principal', 'recruitment.applications.view', 'all'),
    ('principal', 'recruitment.applications.review', 'all'),
    ('stage_head', 'recruitment.jobs.view', 'own_stage'),
    ('stage_head', 'recruitment.applications.view', 'own_stage'),
    ('stage_head', 'recruitment.applications.review', 'own_stage')
) AS g(role_key, permission_key, scope)
JOIN "roles" r ON r."key" = g.role_key
ON CONFLICT ("role_id", "permission_key") DO NOTHING;
