import type { CashListLine, Language, Piastres } from '@school-erp/shared';
import ar from '@school-erp/shared/locales/ar/cash-list.json';
import en from '@school-erp/shared/locales/en/cash-list.json';
import ExcelJS from 'exceljs';
import { NET_NUMBER_FORMAT } from './bank-sheet';

const LABELS: Record<Language, typeof en> = { en, ar };

/** The cash list's total: every Cash line's net, summed in piastres (exact). */
export function cashListTotal(rows: readonly Pick<CashListLine, 'net'>[]): Piastres {
  return rows.reduce((sum, r) => sum + r.net, 0);
}

/**
 * The cash list of an approved run (§6, 2026-11-30): one row per Cash line, in code order like the
 * bank sheet — code, name and department in the caller's language, net in EGP with 2 decimals —
 * then empty "Signature" and "Received on" cells for the employee to fill on paper, and a bold total
 * row. A line of 0.00 is listed (lead decision 6: the signature confirms nothing was paid). Styled
 * like the bank sheet: bold frozen header, right to left in Arabic.
 */
export async function buildCashList(rows: readonly CashListLine[], lang: Language): Promise<Buffer> {
  const t = LABELS[lang];
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t.sheetName, {
    views: [{ rightToLeft: lang === 'ar', state: 'frozen', ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  sheet.columns = [
    { header: t.code, key: 'code', width: 14 },
    { header: t.name, key: 'name', width: 32 },
    { header: t.department, key: 'department', width: 24 },
    { header: t.net, key: 'net', width: 16, style: { numFmt: NET_NUMBER_FORMAT } },
    { header: t.signature, key: 'signature', width: 28 },
    { header: t.receivedOn, key: 'receivedOn', width: 16 },
  ];
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) {
    sheet.addRow({
      code: row.employeeCode,
      name: lang === 'ar' ? row.nameAr : row.nameEn,
      department: lang === 'ar' ? row.departmentNameAr : row.departmentNameEn,
      // Integer piastres → EGP; exact to 2 decimals.
      net: row.net / 100,
      signature: null,
      receivedOn: null,
    });
  }
  const total = sheet.addRow({ code: t.total, net: cashListTotal(rows) / 100 });
  total.font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
