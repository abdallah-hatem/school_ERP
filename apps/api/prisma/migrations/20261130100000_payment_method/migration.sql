-- §3 / §6 payment method (owner 2026-11-30): each employee is paid by Bank or in Cash, and each
-- payroll line keeps the method of its last calculation.

CREATE TYPE "PaymentMethod" AS ENUM ('BANK', 'CASH');

-- Backfill (lead decisions 1 and 15): Bank when an account number or an IBAN is on file, Cash
-- otherwise — the same test as `hasBankDetails` — so no Bank employee is left without bank details.
-- Silent: no audit entries.
ALTER TABLE "employees" ADD COLUMN "payment_method" "PaymentMethod" NOT NULL DEFAULT 'BANK';
UPDATE "employees"
SET "payment_method" = 'CASH'
WHERE COALESCE(BTRIM("bank_account_number"), '') = '' AND COALESCE(BTRIM("iban"), '') = '';

-- Lines of runs approved before the feature are Bank (lead decision 3): their bank sheet stays
-- exactly as it was. A draft's lines take the employee's method now, as its next calculation would.
ALTER TABLE "payroll_lines" ADD COLUMN "payment_method" "PaymentMethod" NOT NULL DEFAULT 'BANK';
UPDATE "payroll_lines" AS l
SET "payment_method" = e."payment_method"
FROM "employees" AS e, "payroll_runs" AS r
WHERE l."employee_id" = e."id" AND l."run_id" = r."id" AND r."status" = 'DRAFT';

CREATE INDEX "payroll_lines_run_id_payment_method_idx" ON "payroll_lines"("run_id", "payment_method");
