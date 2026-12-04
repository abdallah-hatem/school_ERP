import { formTokenDeps, handleFormToken } from '@/lib/apply';

export const dynamic = 'force-dynamic';

/** `GET /careers/api/form-token?job=<publicId>`: the application form's signed token (`lib/apply.ts`). */
export function GET(req: Request): Response {
  return handleFormToken(req, formTokenDeps);
}
