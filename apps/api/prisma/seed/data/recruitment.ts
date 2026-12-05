import {
  ApplicationStage,
  InterviewRoundResult,
  JobQuestionType,
  RejectionReason,
  SEEDED_INTERVIEW_TYPES,
  WorkSystem,
} from '@school-erp/shared';
import type { DepartmentKey, JobTitleKey, StageKey } from './lists';

/*
 * Recruitment demo data (§12, plan T22): one open job with two questions and a few applications in
 * different stages, so the jobs list, the job's stage tabs and an application's page have something
 * to show before the live demo application comes in. Every applicant is made up — generic names,
 * `example.com` addresses, 011 numbers no seeded employee has (theirs are 010…) — and no national ID,
 * so none of them matches a staff member (G-3) or an employee record. No client material.
 */

export const DEMO_JOB = {
  /**
   * The seed's key for the job: its public id (the website's address), fixed instead of random, so
   * a re-run finds the job even after HR renamed it. Looks like any other job's (8 letters/digits).
   */
  publicId: 'm7k2q9xd',
  titleEn: 'Mathematics Teacher — Preparatory',
  titleAr: 'معلم/ة رياضيات — المرحلة الإعدادية',
  stage: 'prep' as StageKey,
  department: 'math' as DepartmentKey,
  jobTitle: 'teacher' as JobTitleKey,
  employmentType: WorkSystem.FULL_TIME,
  openings: 2,
  descriptionEn:
    'Teach mathematics to Grades 7 to 9: four classes of about 28 students each.\n\n' +
    'You will join a team of five mathematics teachers led by a senior teacher who observes and coaches every term.\n\n' +
    '- Plan and teach 20 lessons a week.\n- Set and mark monthly assessments.\n- Meet parents twice a term.',
  descriptionAr:
    'تدريس الرياضيات للصفوف من السابع إلى التاسع: أربعة فصول في كل منها نحو 28 طالبًا.\n\n' +
    'ستنضم إلى فريق من خمسة معلمي رياضيات يقوده معلم أول يتابع ويوجّه كل فصل دراسي.\n\n' +
    '- تخطيط وتدريس 20 حصة أسبوعيًا.\n- إعداد وتصحيح التقييمات الشهرية.\n- لقاء أولياء الأمور مرتين كل فصل دراسي.',
  requirementsEn:
    '- A degree in mathematics or education.\n- At least two years of teaching.\n- Good spoken English.',
  requirementsAr:
    '- مؤهل جامعي في الرياضيات أو التربية.\n- خبرة تدريس سنتين على الأقل.\n- إجادة التحدث بالإنجليزية.',
  questions: [
    {
      labelEn: 'How many years have you taught mathematics?',
      labelAr: 'كم سنة قمت بتدريس الرياضيات؟',
      type: JobQuestionType.SHORT_TEXT,
      required: true,
    },
    {
      labelEn: 'Do you hold a teaching licence?',
      labelAr: 'هل لديك رخصة مزاولة التدريس؟',
      type: JobQuestionType.YES_NO,
      required: false,
    },
  ],
} as const;

export interface SeedApplicant {
  /**
   * The seed's key for the application: the website's submission id it comes in with (G-26), kept
   * with the application for good — also once it is deleted or anonymised — so a re-run never sends
   * the applicant again.
   */
  submissionId: string;
  fullName: string;
  /** The name printed on the generated CV (Latin: the PDF's built-in font has no Arabic). */
  cvName: string;
  email: string;
  phone: string;
  language: 'en' | 'ar';
  /** Answers in the job's question order. */
  answers: readonly [string, boolean | null];
  /** Where the seed leaves it: reached one step at a time from New, as HR would. */
  stage: ApplicationStage;
  /**
   * Interview rounds (owner, 2026-12-05), added while the application is at Interview: the seeded
   * type's code, the school day relative to the seed's today, the time on the school's clock, and
   * the result recorded.
   */
  rounds?: readonly SeedRound[];
  rejection?: RejectionReason;
  /** The admin's own stars (1–5) and note, when HR has looked at it. */
  stars?: number;
  note?: string;
}

export interface SeedRound {
  type: (typeof SEEDED_INTERVIEW_TYPES)[number]['code'];
  /** Days from the seed's today (negative: already happened). */
  dayOffset: number;
  /** `HH:mm` on the school's clock. */
  time: string;
  place?: string;
  result: InterviewRoundResult;
}

export const DEMO_APPLICANTS: readonly SeedApplicant[] = [
  {
    fullName: 'Nour Hassan Ali',
    cvName: 'Nour Hassan Ali',
    email: 'nour.hassan@example.com',
    submissionId: '5eed7220-0000-4000-8000-000000000101',
    phone: '01110000101',
    language: 'en',
    answers: ['3', true],
    stage: ApplicationStage.NEW,
  },
  {
    fullName: 'منى عبد الرحمن سالم',
    cvName: 'Mona Abdelrahman Salem',
    email: 'mona.salem@example.com',
    submissionId: '5eed7220-0000-4000-8000-000000000102',
    phone: '01110000102',
    language: 'ar',
    answers: ['٥', true],
    stage: ApplicationStage.NEW,
  },
  {
    fullName: 'Salma Fathy Ibrahim',
    cvName: 'Salma Fathy Ibrahim',
    email: 'salma.fathy@example.com',
    submissionId: '5eed7220-0000-4000-8000-000000000103',
    phone: '01110000103',
    language: 'en',
    answers: ['4', true],
    stage: ApplicationStage.SHORTLISTED,
    stars: 4,
    note: 'Strong CV, IGCSE experience. Invite to an interview.',
  },
  {
    fullName: 'عمر سعيد خليل',
    cvName: 'Omar Said Khalil',
    email: 'omar.khalil@example.com',
    submissionId: '5eed7220-0000-4000-8000-000000000104',
    phone: '01110000104',
    language: 'ar',
    answers: ['7', true],
    stage: ApplicationStage.INTERVIEW,
    // A passed HR round and a Technical round still to come.
    rounds: [
      { type: 'HR', dayOffset: -3, time: '10:00', place: 'Room 12, main building', result: InterviewRoundResult.PASSED },
      { type: 'TECHNICAL', dayOffset: 2, time: '11:30', place: 'Room 12, main building', result: InterviewRoundResult.SCHEDULED },
    ],
    stars: 5,
  },
  {
    fullName: 'Heba Mahmoud Younis',
    cvName: 'Heba Mahmoud Younis',
    email: 'heba.younis@example.com',
    submissionId: '5eed7220-0000-4000-8000-000000000105',
    phone: '01110000105',
    language: 'en',
    answers: ['6', false],
    stage: ApplicationStage.OFFER,
    rounds: [
      { type: 'HR', dayOffset: -10, time: '09:30', place: 'Room 12, main building', result: InterviewRoundResult.PASSED },
      { type: 'DEMO_LESSON', dayOffset: -7, time: '12:00', place: 'Grade 8 classroom', result: InterviewRoundResult.PASSED },
    ],
    stars: 4,
    note: 'Good demo lesson. Offer sent by phone; waiting for her answer.',
  },
  {
    fullName: 'Youssef Tarek Nabil',
    cvName: 'Youssef Tarek Nabil',
    email: 'youssef.nabil@example.com',
    submissionId: '5eed7220-0000-4000-8000-000000000106',
    phone: '01110000106',
    language: 'en',
    answers: ['1', null],
    stage: ApplicationStage.REJECTED,
    rejection: RejectionReason.NOT_A_FIT,
  },
];

/** The forward path every seeded application walks, one step at a time (§12: no skipping). */
export const FORWARD: readonly ApplicationStage[] = [
  ApplicationStage.NEW,
  ApplicationStage.SHORTLISTED,
  ApplicationStage.INTERVIEW,
  ApplicationStage.OFFER,
];

/**
 * A small, valid one-page PDF CV (Helvetica, Latin text only) for a seeded applicant: generated, so
 * the repo holds no binary and each CV shows whose it is when HR opens it.
 */
export function demoCvPdf(name: string, lines: readonly string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '');
  const text = [
    'BT /F1 22 Tf 72 760 Td',
    `(${esc(name)}) Tj`,
    '/F1 12 Tf 0 -28 Td (Curriculum vitae - demo data, not a real person) Tj',
    ...lines.map((l) => `0 -20 Td (${esc(l)}) Tj`),
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}
