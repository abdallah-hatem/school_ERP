import type { CashListLine } from '@school-erp/shared';
import ExcelJS from 'exceljs';
import { buildCashList, cashListTotal } from './cash-list';

const row = (over: Partial<CashListLine>): CashListLine => ({
  employeeCode: 'EMP-0002',
  nameEn: 'Bassem Adel',
  nameAr: 'باسم عادل',
  departmentNameEn: 'Services',
  departmentNameAr: 'الخدمات',
  net: 510_000,
  ...over,
});

async function read(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb.worksheets[0];
}

describe('buildCashList (§6)', () => {
  it('cash_list_has_code_name_department_net_then_empty_signature_and_received_on_and_a_bold_total', async () => {
    const sheet = await read(
      await buildCashList([row({}), row({ employeeCode: 'EMP-0004', nameEn: 'Dina Samir', nameAr: 'دينا سمير', net: 450_000 })], 'en'),
    );
    expect(sheet.getRow(1).values).toEqual([undefined, 'Employee code', 'Name', 'Department', 'Net (EGP)', 'Signature', 'Received on']);
    expect(sheet.getRow(2).values).toEqual([undefined, 'EMP-0002', 'Bassem Adel', 'Services', 5_100]);
    expect([5, 6].map((c) => sheet.getRow(3).getCell(c).value)).toEqual([null, null]);
    const total = sheet.getRow(4);
    expect(total.getCell(1).value).toBe('Total');
    // 5,100.00 + 4,500.00 = 9,600.00 (scenario 5).
    expect(total.getCell(4).value).toBe(9_600);
    expect(total.font?.bold).toBe(true);
    expect(sheet.actualRowCount).toBe(4);
  });

  it('cash_list_in_arabic_reads_right_to_left_with_arabic_names', async () => {
    const sheet = await read(await buildCashList([row({})], 'ar'));
    expect(sheet.views[0]?.rightToLeft).toBe(true);
    expect(sheet.getRow(1).getCell(5).value).toBe('التوقيع');
    expect(sheet.getRow(2).getCell(2).value).toBe('باسم عادل');
    expect(sheet.getRow(2).getCell(3).value).toBe('الخدمات');
    expect(sheet.getRow(3).getCell(1).value).toBe('الإجمالي');
  });

  it('a_0_00_line_is_listed_and_counts_0_in_the_total (decision 6, scenario 10)', async () => {
    const rows = [row({ employeeCode: 'EMP-0001', net: 900_000 }), row({ employeeCode: 'EMP-0004', net: 0 })];
    expect(cashListTotal(rows)).toBe(900_000);
    const sheet = await read(await buildCashList(rows, 'en'));
    expect(sheet.getRow(3).getCell(4).value).toBe(0);
    expect(sheet.getRow(4).getCell(4).value).toBe(9_000);
  });
});
