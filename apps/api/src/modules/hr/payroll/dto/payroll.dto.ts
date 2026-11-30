import {
  ADJUSTMENT_TYPES,
  PAYMENT_METHODS,
  type PaymentMethod,
  type AdjustmentType,
  type CreateAdjustmentRequest,
  type CreatePayrollRunRequest,
  type PayrollRunQuery,
} from '@school-erp/shared';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_MONTHLY_PIASTRES } from '@school-erp/shared';
import { IsMonth } from '../../../../common/validators/month.validator';
import { PayrollPaginationQueryDto } from '../../../../common/dto/pagination-query.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Largest single adjustment: EGP 1,000,000.00 (`MAX_MONTHLY_PIASTRES`, owner 2026-11-19). */
export const MAX_ADJUSTMENT_PIASTRES = MAX_MONTHLY_PIASTRES;

/** `POST /hr/payroll-runs` — one run per month (§6). */
export class CreatePayrollRunDto implements CreatePayrollRunRequest {
  @IsMonth()
  month: string;
}

/** `GET /hr/payroll-runs/:id?search&departmentId&flagged` — filters the lines, not the totals. */
export class PayrollRunQueryDto extends PayrollPaginationQueryDto implements PayrollRunQuery {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  /** The department snapshot on the line (where the employee was at calculation). */
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  flagged?: boolean;

  /** Lines paid this way (§6): only among the lines whose pay the viewer sees. */
  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: PaymentMethod;
}

/** `POST /hr/payroll-runs/:id/adjustments` — a one-off addition or deduction (§6). */
export class CreateAdjustmentDto implements CreateAdjustmentRequest {
  @IsUUID()
  employeeId: string;

  @IsIn(ADJUSTMENT_TYPES)
  type: AdjustmentType;

  /** Whole piastres, > 0. */
  @IsInt()
  @Min(1)
  @Max(MAX_ADJUSTMENT_PIASTRES)
  amount: number;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
