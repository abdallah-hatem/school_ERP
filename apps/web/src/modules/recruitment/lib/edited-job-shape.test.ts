import { describe, expect, it } from 'vitest';
import { ErrorCode, JobQuestionType, JobStatus, type Job } from '@school-erp/shared';
import type { ApiResult } from '@/lib/types';
import { job } from '../test/fixtures';
import { editedJobShape } from './edited-job-shape';

const loaded = (data: Job) => ({ success: true, status: 200, data }) as ApiResult<Job>;
const refused = (status: number, error: string) => ({ success: false, status, error, message: 'x' }) as unknown as ApiResult<Job>;

describe('editedJobShape — what the edit route hands its skeleton (EditJobLayout)', () => {
  it('counts and flags only: the status, how many questions, whether they are locked', () => {
    const question = { labelEn: 'Private wording', labelAr: 'صياغة', type: JobQuestionType.SHORT_TEXT, required: false };
    const saved = job({
      status: JobStatus.OPEN,
      questionsLocked: true,
      questions: [
        { ...question, id: 'q-1', sortOrder: 0 },
        { ...question, id: 'q-2', sortOrder: 1 },
      ],
    });
    const shape = editedJobShape(loaded(saved));
    expect(shape).toEqual({ status: JobStatus.OPEN, questions: 2, questionsLocked: true });
    // Nothing the person wrote reaches the skeleton.
    expect(JSON.stringify(shape)).not.toContain('Private wording');
    expect(JSON.stringify(shape)).not.toContain(saved.titleEn);

    expect(editedJobShape(loaded(job({ status: JobStatus.DRAFT, questions: [] })))).toEqual({
      status: JobStatus.DRAFT,
      questions: 0,
      questionsLocked: false,
    });
  });

  it('undefined when the job can’t be read (the page then says why)', () => {
    expect(editedJobShape(refused(404, ErrorCode.NOT_FOUND))).toBeUndefined();
    expect(editedJobShape(refused(500, ErrorCode.INTERNAL_ERROR))).toBeUndefined();
    expect(editedJobShape({ success: true, status: 200 } as ApiResult<Job>)).toBeUndefined();
  });
});
