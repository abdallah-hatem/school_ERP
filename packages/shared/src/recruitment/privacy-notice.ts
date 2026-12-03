/*
 * The careers website's privacy notice (spec → Privacy → The notice; GUESS — the text needs the
 * school's and a lawyer's check). Settings → Recruitment holds it in English and Arabic as plain text
 * (paragraphs); the school's own text is entered at setup, never in code. This generic one, which
 * names no school, is the default until then.
 */

/** Where the retention months go: filled from `recruitment.retention.months` when shown. */
export const RETENTION_MONTHS_SLOT = '{retentionMonths}';

export const DEFAULT_PRIVACY_NOTICE = {
  en: [
    'How we use your application.',
    'We use the details and CV you send only to consider you for this job and, if you are hired, to prepare your employee record. Only the school’s recruitment staff can see them. We don’t share them outside the school or use them for anything else.',
    `If you are not selected, or you withdraw, we delete your application and CV ${RETENTION_MONTHS_SLOT} months after that decision. To ask what we hold about you, to correct it or to have it deleted earlier, contact the school.`,
    'This follows Egypt’s Personal Data Protection Law (No. 151 of 2020).',
  ].join('\n\n').trim(),
  ar: [
    'كيف نستخدم طلبك.',
    'نستخدم البيانات والسيرة الذاتية التي ترسلها فقط للنظر في تعيينك في هذه الوظيفة، وإذا تم تعيينك، لإعداد ملفك الوظيفي. لا يطّلع عليها إلا فريق التوظيف في المدرسة، ولا نشاركها خارج المدرسة ولا نستخدمها لأي غرض آخر.',
    `إذا لم يتم اختيارك أو انسحبت، نحذف طلبك وسيرتك الذاتية بعد مرور ${RETENTION_MONTHS_SLOT} من الأشهر على ذلك القرار. لمعرفة ما نحتفظ به من بياناتك أو لتصحيحها أو لحذفها قبل ذلك، تواصل مع المدرسة.`,
    'يتوافق ذلك مع قانون حماية البيانات الشخصية المصري (رقم 151 لسنة 2020).',
  ].join('\n\n').trim(),
} as const;

/** The notice as the applicant reads it: every `{retentionMonths}` filled in. */
export function privacyNoticeText(template: string, retentionMonths: number): string {
  return template.split(RETENTION_MONTHS_SLOT).join(String(retentionMonths));
}
