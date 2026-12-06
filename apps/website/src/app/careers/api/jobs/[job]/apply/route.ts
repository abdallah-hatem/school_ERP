import { applyDeps, handleApply } from '@/modules/careers';

export const dynamic = 'force-dynamic';

/** `POST /careers/api/jobs/<publicId>/apply`: the application form's submission (`modules/careers/apply/apply.ts`). */
export async function POST(req: Request, { params }: { params: Promise<{ job: string }> }): Promise<Response> {
  const { job } = await params;
  return handleApply(req, job, applyDeps);
}
