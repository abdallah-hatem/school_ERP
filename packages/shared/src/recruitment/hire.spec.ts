import { describe, expect, it } from 'vitest';
import { applicantNameFields } from './hire';

/* Hired → employee's pre-fill (plan T6, scenario 26): the name in the field of its script. */
describe('applicantNameFields', () => {
  it('S26 — an Arabic name goes in the Arabic field; the English one is left for HR', () => {
    expect(applicantNameFields('منى أحمد')).toEqual({ nameEn: '', nameAr: 'منى أحمد' });
  });

  it('a Latin name goes in the English field', () => {
    expect(applicantNameFields('  Nour Hassan ')).toEqual({ nameEn: 'Nour Hassan', nameAr: '' });
  });

  it('a mixed name with any Arabic letter is read as Arabic', () => {
    expect(applicantNameFields('Sara سارة')).toEqual({ nameEn: '', nameAr: 'Sara سارة' });
  });

  it('Arabic-Indic digits alone are not Arabic letters', () => {
    expect(applicantNameFields('Omar ٢')).toEqual({ nameEn: 'Omar ٢', nameAr: '' });
  });

  it('no name (a deleted application) → both empty', () => {
    expect(applicantNameFields(null)).toEqual({ nameEn: '', nameAr: '' });
  });
});
