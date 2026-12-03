-- Recruitment (T16 follow-up, plan docs/plans/2026-12-03-recruitment-plan.md): the website's id for
-- one form submission (`Idempotency-Key`). A repeat of a stored submission — the website retrying
-- after its answer was lost — answers 201 without storing a second application. Null for
-- applications stored before it, or sent without one.

-- AlterTable
ALTER TABLE "recruitment_applications" ADD COLUMN     "submission_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_applications_submission_id_key" ON "recruitment_applications"("submission_id");
