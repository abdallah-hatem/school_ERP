import { describe, expect, it } from 'vitest';
import { PaymentMethod } from '../enums';
import { defaultPaymentMethod, hasBankDetails, paymentMethodIssue, paymentSplit } from './payment-method';

const IBAN = 'EG380019000500000000263180002';

describe('hasBankDetails (lead decision 1: an account number or an IBAN)', () => {
  it('an_account_number_counts', () => {
    expect(hasBankDetails({ bankAccountNumber: '0123456789' })).toBe(true);
  });
  it('an_iban_alone_counts', () => {
    expect(hasBankDetails({ iban: IBAN })).toBe(true);
  });
  it('a_bank_name_alone_does_not_count', () => {
    expect(hasBankDetails({ bankName: 'Bank Misr' })).toBe(false);
  });
  it('blank_text_does_not_count', () => {
    expect(hasBankDetails({ bankAccountNumber: '   ', iban: '' })).toBe(false);
    expect(hasBankDetails({ bankAccountNumber: null, iban: null })).toBe(false);
  });
});

describe('defaultPaymentMethod (the backfill rule)', () => {
  it('bank_details_on_file_give_bank', () => {
    expect(defaultPaymentMethod({ bankName: 'NBE', bankAccountNumber: '1', iban: IBAN })).toBe(PaymentMethod.BANK);
  });
  it('no_bank_details_give_cash', () => {
    expect(defaultPaymentMethod({})).toBe(PaymentMethod.CASH);
  });
});

describe('paymentMethodIssue (§3: a Bank employee must have bank details)', () => {
  it('bank_without_details_is_refused', () => {
    expect(paymentMethodIssue(PaymentMethod.BANK, { bankName: 'Bank Misr' })).toBe('bankDetailsRequired');
  });
  it('bank_with_an_account_number_is_fine', () => {
    expect(paymentMethodIssue(PaymentMethod.BANK, { bankAccountNumber: '1' })).toBeNull();
  });
  it('cash_needs_nothing_and_may_keep_details', () => {
    expect(paymentMethodIssue(PaymentMethod.CASH, {})).toBeNull();
    expect(paymentMethodIssue(PaymentMethod.CASH, { bankAccountNumber: '1', iban: IBAN })).toBeNull();
  });
});

describe('paymentSplit (§6: bank + cash = net)', () => {
  it('every_method_is_present_even_with_no_line', () => {
    expect(paymentSplit([])).toEqual({ BANK: { employees: 0, net: 0 }, CASH: { employees: 0, net: 0 } });
  });
  it('march_draft_splits_20550_bank_and_9600_cash_of_30150 (scenario 3)', () => {
    const split = paymentSplit([
      { paymentMethod: PaymentMethod.BANK, employees: 2, net: 2_055_000 },
      { paymentMethod: PaymentMethod.CASH, employees: 2, net: 960_000 },
    ]);
    expect(split.BANK.net).toBe(2_055_000);
    expect(split.CASH.net).toBe(960_000);
    expect(split.BANK.net + split.CASH.net).toBe(3_015_000);
  });
  it('an_all_cash_month_has_a_bank_total_of_0 (scenario 12)', () => {
    const split = paymentSplit([{ paymentMethod: PaymentMethod.CASH, employees: 3, net: 1_830_000 }]);
    expect(split.BANK).toEqual({ employees: 0, net: 0 });
    expect(split.CASH.net).toBe(1_830_000);
  });
});
