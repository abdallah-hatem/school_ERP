import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import { ErrorCode } from '@school-erp/shared';
import type { ApiResult } from '@/lib/types';
import { orNotFound } from './or-not-found';

const refused = (status: number, error: string) => ({ success: false, status, error, message: 'x' }) as unknown as ApiResult<{ id: string }>;

describe('orNotFound — an application or job the viewer may not see', () => {
  it('404 (gone, outside the scope) → the not-found page', () => {
    expect(() => orNotFound(refused(404, ErrorCode.NOT_FOUND), 'application x')).toThrow('NEXT_NOT_FOUND');
  });

  it('409 OWN_APPLICATION (one’s own application, G-6) → the not-found page, never the error screen', () => {
    expect(() => orNotFound(refused(409, ErrorCode.OWN_APPLICATION), 'application x')).toThrow('NEXT_NOT_FOUND');
  });

  it('anything else is the error screen; a success is its data', () => {
    expect(() => orNotFound(refused(500, ErrorCode.INTERNAL_ERROR), 'application x')).toThrow("application x couldn't load (500)");
    expect(orNotFound({ success: true, data: { id: 'a' } } as ApiResult<{ id: string }>, 'application x')).toEqual({ id: 'a' });
  });
});
