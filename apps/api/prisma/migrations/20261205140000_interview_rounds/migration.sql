-- Interview rounds (owner, 2026-12-05; plan docs/plans/2026-12-05-interview-rounds.md): the Interview
-- stage holds any number of rounds instead of one date / time and place. The school's round types are
-- a list in Settings → Recruitment, seeded with four generic types.
--
-- Written to run on a database with data, in one transaction (Prisma's): every live application with
-- an interview date or place gets one round with them — no type (shown as "Interview"), result
-- Scheduled — and only then do the two old columns go. Nothing is lost. A deleted application's
-- leftover place (Delete now and the retention purge never cleared it) is not carried over: it goes
-- with the columns, as its other personal data already went.

-- CreateEnum
CREATE TYPE "RecruitmentInterviewResult" AS ENUM ('SCHEDULED', 'PASSED', 'NOT_PASSED', 'NO_SHOW');

-- CreateTable
CREATE TABLE "recruitment_interview_types" (
    "id" UUID NOT NULL,
    "code" TEXT,
    "name_en" VARCHAR(100) NOT NULL,
    "name_ar" VARCHAR(100) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "search_text" TEXT GENERATED ALWAYS AS (search_fold(coalesce("name_en", '') || ' ' || coalesce("name_ar", ''))) STORED,
    "search_compact" TEXT GENERATED ALWAYS AS (replace(search_fold(coalesce("name_en", '') || ' ' || coalesce("name_ar", '')), ' ', '')) STORED,

    CONSTRAINT "recruitment_interview_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_interview_rounds" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "type_id" UUID,
    "scheduled_at" TIMESTAMP(3),
    "place" VARCHAR(200),
    "result" "RecruitmentInterviewResult" NOT NULL DEFAULT 'SCHEDULED',
    "note" VARCHAR(1000),
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_interview_rounds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recruitment_interview_rounds_version_check" CHECK ("version" >= 1)
);

-- CreateTable
CREATE TABLE "recruitment_interview_round_interviewers" (
    "round_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "recruitment_interview_round_interviewers_pkey" PRIMARY KEY ("round_id","employee_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_interview_types_code_key" ON "recruitment_interview_types"("code");

-- CreateIndex
CREATE INDEX "recruitment_interview_types_is_active_idx" ON "recruitment_interview_types"("is_active");

-- CreateIndex
CREATE INDEX "recruitment_interview_types_sort_order_idx" ON "recruitment_interview_types"("sort_order");

-- CreateIndex
CREATE INDEX "recruitment_interview_types_search_text_idx" ON "recruitment_interview_types" USING GIN ("search_text" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "recruitment_interview_types_search_compact_idx" ON "recruitment_interview_types" USING GIN ("search_compact" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "recruitment_interview_rounds_application_id_scheduled_at_idx" ON "recruitment_interview_rounds"("application_id", "scheduled_at");

-- CreateIndex
CREATE INDEX "recruitment_interview_rounds_type_id_idx" ON "recruitment_interview_rounds"("type_id");

-- CreateIndex
CREATE INDEX "recruitment_interview_rounds_cancelled_by_id_idx" ON "recruitment_interview_rounds"("cancelled_by_id");

-- CreateIndex
CREATE INDEX "recruitment_interview_rounds_created_by_id_idx" ON "recruitment_interview_rounds"("created_by_id");

-- CreateIndex
CREATE INDEX "recruitment_interview_rounds_updated_by_id_idx" ON "recruitment_interview_rounds"("updated_by_id");

-- CreateIndex
CREATE INDEX "recruitment_interview_round_interviewers_employee_id_idx" ON "recruitment_interview_round_interviewers"("employee_id");

-- AddForeignKey
ALTER TABLE "recruitment_interview_rounds" ADD CONSTRAINT "recruitment_interview_rounds_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "recruitment_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_rounds" ADD CONSTRAINT "recruitment_interview_rounds_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "recruitment_interview_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_rounds" ADD CONSTRAINT "recruitment_interview_rounds_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_rounds" ADD CONSTRAINT "recruitment_interview_rounds_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_rounds" ADD CONSTRAINT "recruitment_interview_rounds_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_round_interviewers" ADD CONSTRAINT "recruitment_interview_round_interviewers_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "recruitment_interview_rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_round_interviewers" ADD CONSTRAINT "recruitment_interview_round_interviewers_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 1. The four seeded round types (packages/shared SEEDED_INTERVIEW_TYPES), fixed ids so every
-- school's database names them alike; the school renames, hides and reorders them.
INSERT INTO "recruitment_interview_types" ("id", "code", "name_en", "name_ar", "sort_order", "created_at", "updated_at") VALUES
    ('5eed0000-0000-4000-8000-0000000001a1', 'HR', 'HR', 'الموارد البشرية', 1, now(), now()),
    ('5eed0000-0000-4000-8000-0000000001a2', 'TECHNICAL', 'Technical', 'فنية', 2, now(), now()),
    ('5eed0000-0000-4000-8000-0000000001a3', 'DEMO_LESSON', 'Demo lesson', 'حصة تجريبية', 3, now(), now()),
    ('5eed0000-0000-4000-8000-0000000001a4', 'PRINCIPAL', 'Principal', 'مدير المدرسة', 4, now(), now());

-- 2. The old single interview → one round (no type, Scheduled), for every live application that had
-- a date or a place, whatever its stage now. Dated when it was last moved (or received).
INSERT INTO "recruitment_interview_rounds" ("id", "application_id", "scheduled_at", "place", "created_at", "updated_at")
SELECT gen_random_uuid(), "id", "interview_at", "interview_place", coalesce("stage_changed_at", "applied_at"), coalesce("stage_changed_at", "applied_at")
FROM "recruitment_applications"
WHERE "deleted_at" IS NULL AND ("interview_at" IS NOT NULL OR "interview_place" IS NOT NULL);

-- 3. Then the old columns go.
ALTER TABLE "recruitment_applications" DROP COLUMN "interview_at",
DROP COLUMN "interview_place";
