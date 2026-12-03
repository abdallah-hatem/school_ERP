-- Recruitment jobs (T2, plan docs/plans/2026-12-03-recruitment-plan.md): who last changed a job's
-- status and when, so a stale action (Publish on a job someone else closed meanwhile) is refused
-- naming them (409 JOB_STATUS_CHANGED). Null by = the system (the deadline close) or a deleted user.

-- AlterTable
ALTER TABLE "recruitment_jobs" ADD COLUMN     "status_changed_at" TIMESTAMP(3),
ADD COLUMN     "status_changed_by_id" UUID;

-- CreateIndex
CREATE INDEX "recruitment_jobs_status_changed_by_id_idx" ON "recruitment_jobs"("status_changed_by_id");

-- AddForeignKey
ALTER TABLE "recruitment_jobs" ADD CONSTRAINT "recruitment_jobs_status_changed_by_id_fkey" FOREIGN KEY ("status_changed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
