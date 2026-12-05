import type { WebsiteJobDetail } from '@school-erp/shared';

/** A job as the ERP's `GET /jobs/:publicId` answers it (open), for the unit tests. */
export function aJob(over: Partial<WebsiteJobDetail> = {}): WebsiteJobDetail {
  return {
    publicId: 'ab12cd34',
    slug: 'maths-teacher',
    title: { en: 'Maths teacher', ar: 'معلم رياضيات' },
    department: { en: 'Mathematics', ar: 'الرياضيات' },
    stage: { en: 'Primary', ar: 'الابتدائية' },
    otherStages: [],
    employmentType: 'FULL_TIME',
    openings: 2,
    deadline: '2026-12-20',
    publishedAt: '2026-12-01T08:00:00.000Z',
    status: 'OPEN',
    description: { en: 'We teach maths.\n\n- Grades 7 to 9', ar: 'ندرّس الرياضيات.' },
    requirements: { en: '- A degree', ar: null },
    questions: [],
    closedAt: null,
    ...over,
  };
}
