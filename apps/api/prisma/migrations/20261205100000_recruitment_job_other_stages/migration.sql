-- A job post's other stages (owner, 2026-12-05): "Also teaches in", like an employee's
-- (`employee_stages`). Who in a stage sees the job is its main stage or any of these (§12, §2).
-- A stage in use is never deleted, only hidden (Restrict); a job's rows go with it (Cascade).
CREATE TABLE "recruitment_job_stages" (
    "job_id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_job_stages_pkey" PRIMARY KEY ("job_id","stage_id")
);
CREATE INDEX "recruitment_job_stages_stage_id_idx" ON "recruitment_job_stages"("stage_id");
ALTER TABLE "recruitment_job_stages" ADD CONSTRAINT "recruitment_job_stages_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "recruitment_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recruitment_job_stages" ADD CONSTRAINT "recruitment_job_stages_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
