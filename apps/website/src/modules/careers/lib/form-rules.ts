import { CV_UPLOAD, RECRUITMENT_LIMITS } from '@school-erp/shared';
import type { FormRules } from './application-form';

/**
 * The application form's limits, from the shared rules the ERP checks too. Server side only (the
 * apply page hands them to the form): the shared package's barrel must not reach the browser.
 */
export const FORM_RULES: FormRules = {
  fullNameMin: RECRUITMENT_LIMITS.fullNameMin,
  fullNameMax: RECRUITMENT_LIMITS.fullNameMax,
  emailMax: RECRUITMENT_LIMITS.emailMax,
  phoneMax: RECRUITMENT_LIMITS.phoneMax,
  noteMax: RECRUITMENT_LIMITS.applicantNoteMax,
  shortAnswerMax: RECRUITMENT_LIMITS.shortAnswerMax,
  longAnswerMax: RECRUITMENT_LIMITS.longAnswerMax,
  cvMaxBytes: CV_UPLOAD.maxBytes,
};
