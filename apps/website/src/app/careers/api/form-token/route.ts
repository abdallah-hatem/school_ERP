import { formTokenDeps, handleFormToken } from '@/modules/careers';

export const dynamic = 'force-dynamic';

/** `GET /careers/api/form-token?job=<publicId>`: the application form's signed token (`modules/careers/apply/apply.ts`). */
export function GET(req: Request): Response {
  return handleFormToken(req, formTokenDeps);
}
