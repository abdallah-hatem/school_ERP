import { applyDeps, handleApply } from '@/lib/apply';

export const dynamic = 'force-dynamic';

/** `POST /careers/api/jobs/<publicId>/apply`: the application form's submission (`lib/apply.ts`). */
export async function POST(req: Request, { params }: { params: Promise<{ job: string }> }): Promise<Response> {
  const { job } = await params;
  return handleApply(req, job, applyDeps);
}
