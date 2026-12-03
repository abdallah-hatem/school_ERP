/*
 * Hired → employee (spec → Hired → employee; plan T6): how an applicant's one name field pre-fills
 * the employee's two.
 */

/** Arabic letters (the Arabic script, presentation forms included). */
const ARABIC = /(?=\p{Script=Arabic})\p{L}/u;

/**
 * The applicant's full name in the employee field of its script: any Arabic letter → the Arabic
 * name; else the English name. The other is left empty for HR to type.
 *
 * @example applicantNameFields('منى أحمد') // { nameEn: '', nameAr: 'منى أحمد' }
 */
export function applicantNameFields(fullName: string | null): { nameEn: string; nameAr: string } {
  const name = (fullName ?? '').trim();
  return ARABIC.test(name) ? { nameEn: '', nameAr: name } : { nameEn: name, nameAr: '' };
}
