'use client';

import { PAYROLL_PAGINATION, type CashListLine, type Uuid } from '@school-erp/shared';
import { callApi } from '@/lib/callApi';
import { GET_CASH_LIST } from '../apis';

/**
 * Every Cash line of an approved run, for print (§6): the API's pages of 500, read one after the
 * other — never the page on screen. `null` when a page fails.
 */
export async function loadEveryCashLine(runId: Uuid): Promise<CashListLine[] | null> {
  const out: CashListLine[] = [];
  for (let page = 1; ; page++) {
    const res = await callApi(GET_CASH_LIST(runId, { page, limit: PAYROLL_PAGINATION.maxLimit }), { showErrorToast: false });
    if (!res.success || !res.data) return null;
    out.push(...res.data.items);
    if (out.length >= res.data.total || res.data.items.length === 0) return out;
  }
}
