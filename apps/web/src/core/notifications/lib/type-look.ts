import {
  ContractEndIcon,
  ContractsIcon,
  LatenessDueIcon,
  NotificationsIcon,
  PayrollDueIcon,
  PayrollIcon,
  PenaltiesIcon,
  ProbationEndIcon,
  RecruitmentModuleIcon,
  type AppIcon,
} from '@/shared/components/ui/icons';

/**
 * Each type's icon and the soft tint of its chip (design/mockups/notifications.html): penalties in
 * the "needs a look" warning tone, payroll in primary, the employee reminders in info, lateness in
 * the sunflower "in progress" tone. A type added later without an entry gets the plain bell.
 */
const LOOKS: Record<string, { icon: AppIcon; tone: string }> = {
  'hr.penalty.awaiting_approval': { icon: PenaltiesIcon, tone: 'bg-warning-soft text-warning-ink' },
  'hr.payroll.ready_to_approve': { icon: PayrollIcon, tone: 'bg-primary-soft text-primary' },
  // Sent back by Accounting: needs a look before it is approved again.
  'hr.payroll.returned_by_accounting': { icon: PayrollIcon, tone: 'bg-warning-soft text-warning-ink' },
  'hr.contract.ending_soon': { icon: ContractEndIcon, tone: 'bg-info-soft text-info-ink' },
  // The renewal season (spec 2026-11-24): reminders in info; a waiting request needs a look.
  'hr.contract.renewals_due': { icon: ContractsIcon, tone: 'bg-info-soft text-info-ink' },
  'hr.contract.notice_window_opens': { icon: ContractsIcon, tone: 'bg-info-soft text-info-ink' },
  'hr.contract.notice_window_closing': { icon: ContractsIcon, tone: 'bg-accent-soft text-accent-foreground' },
  'hr.contract.early_termination_waiting': { icon: ContractsIcon, tone: 'bg-warning-soft text-warning-ink' },
  'hr.probation.ending_soon': { icon: ProbationEndIcon, tone: 'bg-info-soft text-info-ink' },
  'hr.lateness.not_entered': { icon: LatenessDueIcon, tone: 'bg-accent-soft text-accent-foreground' },
  'hr.payroll.not_prepared': { icon: PayrollDueIcon, tone: 'bg-primary-soft text-primary' },
  'hr.payroll.not_approved': { icon: PayrollDueIcon, tone: 'bg-primary-soft text-primary' },
  // Recruitment (§12): a new application to look at; a job its deadline closed.
  'recruitment.application.received': { icon: RecruitmentModuleIcon, tone: 'bg-primary-soft text-primary' },
  'recruitment.job.closed_at_deadline': { icon: RecruitmentModuleIcon, tone: 'bg-info-soft text-info-ink' },
};

const FALLBACK = { icon: NotificationsIcon, tone: 'bg-secondary text-muted-foreground' };

export function typeLook(type: string): { icon: AppIcon; tone: string } {
  return LOOKS[type] ?? FALLBACK;
}
