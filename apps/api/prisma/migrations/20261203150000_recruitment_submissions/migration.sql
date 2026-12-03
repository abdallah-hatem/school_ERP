-- Recruitment (T16 follow-up, G-26; plan docs/plans/2026-12-03-recruitment-plan.md): the website's
-- ids for form submissions (`Idempotency-Key`), each with the application it reached — a new one
-- or the one it counted as "applied again". A repeat of a seen id (the website retrying after its
-- answer was lost, a double click) answers 201 and changes nothing. Removed with the application.

-- CreateTable
CREATE TABLE "recruitment_submissions" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recruitment_submissions_application_id_idx" ON "recruitment_submissions"("application_id");

-- AddForeignKey
ALTER TABLE "recruitment_submissions" ADD CONSTRAINT "recruitment_submissions_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "recruitment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
