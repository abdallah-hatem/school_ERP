-- Scheduled jobs (core/jobs): a run may report what it did — counts and ids, never a value it saw —
-- kept on its row (recruitment's retention purge: applications purged, CV files deleted and retried,
-- orphan files swept). Null for the jobs that don't report.

-- AlterTable
ALTER TABLE "job_runs" ADD COLUMN     "summary" TEXT;
