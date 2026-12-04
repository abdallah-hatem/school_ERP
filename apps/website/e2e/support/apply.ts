import { expect, type Page } from '@playwright/test';

/*
 * The application form's smoke helpers (plan T18): a small PDF and a file the picker refuses, an
 * email unique to the run (the website allows 3 submissions an hour per IP + email), and filling
 * the form through its test ids so the same steps work in English and Arabic.
 */

/** A PDF by its first bytes — what both the website and the ERP check. */
export const SMALL_PDF = {
  name: 'cv.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'),
};

/** A picture named as what it is: the picker refuses it at once. */
export const NOT_A_CV = { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) };

/** An address no other run or test uses. */
export function runEmail(tag: string): string {
  return `smoke-${tag}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}@example.com`;
}

/** Fills every field the smoke job asks for (its two required questions included) and ticks the consent. */
export async function fillApplication(page: Page, values: { name: string; phone: string; email: string; answer: string; yes: string }) {
  await page.getByTestId('field-fullName').fill(values.name);
  await page.getByTestId('field-phone').fill(values.phone);
  await page.getByTestId('field-email').fill(values.email);
  await page.getByTestId('field-cv').setInputFiles(SMALL_PDF);
  await expect(page.getByTestId('cv-name')).toHaveText(SMALL_PDF.name);
  await page.getByTestId('question-input').first().fill(values.answer);
  await page.getByRole('radio', { name: values.yes }).check();
  await page.getByTestId('field-consent').check();
}
